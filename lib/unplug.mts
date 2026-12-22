import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import Module from 'node:module';
import {dirname, join} from 'node:path';
import type {PnpApi} from '@yarnpkg/pnp';

type PnpModule = {
	/**
	 * Only available when running within the Yarn PnP runtime.
	 */
	findPnpApi?: ( lookupSource: string ) => PnpApi | null;
};

type UnpluggedPackage = {
	/**
	 * Path of the package within both the zip and the unplugged directory.
	 */
	innerPath: string;
	name: string;
	unpluggedDirectory: string;
	/**
	 * Unique directory name.
	 */
	slug: string;
	zipPrefix: string;
};

type Platform = {
	cpu: string;
	libc: 'glibc' | 'musl' | null;
	os: string;
};

type PlatformConditions = {
	cpu?: string | string[];
	libc?: string | string[];
	os?: string | string[];
};

/**
 * Yarn considers a package without this file as not installed.
 */
const READY_MARKER = '.ready';
const RENAME_ATTEMPTS = 10;
const RENAME_DELAY = 50;
const REQUIRED_BINARY = /^(?:@rolldown\/binding|lightningcss)-(?<target>.+)$/;
const VIRTUAL_REFERENCE = /^virtual:.+#npm:(?<version>[^:]+)/;
const VIRTUAL_SLUG = /-virtual-[0-9a-f]+$/;
const ZIP_HASHES = /^(?:[0-9a-f]{10}-)?[0-9a-z]+\.zip$/;
const UNPLUGGED_LOCATION = /^(?<yarnDirectory>.+)[\\/]unplugged[\\/](?<slug>[^\\/]+)[\\/](?<innerPath>node_modules[\\/].+?)[\\/]?$/;


function getLibc(): Platform['libc'] {
	if ( 'linux' !== process.platform ) {
		return null;
	}
	const report = process.report.getReport() as { header: { glibcVersionRuntime?: string } };
	return 'string' === typeof report.header.glibcVersionRuntime ? 'glibc' : 'musl';
}


function getPlatform(): Platform {
	return {
		cpu: process.arch,
		libc: getLibc(),
		os: process.platform,
	};
}


function isConditionMet( condition: string | string[] | undefined, current: string | null ): boolean {
	const values = [ condition ?? [] ].flat();
	const allowed = values.filter( value => ! value.startsWith( '!' ) );

	return ! values.includes( `!${current}` ) &&
		( 0 === allowed.length || allowed.includes( 'any' ) || ( 'string' === typeof current && allowed.includes( current ) ) );
}


function isSupported( packageDirectory: string, platform: Platform ): boolean {
	const {cpu, libc, os}: PlatformConditions = JSON.parse( readFileSync( join( packageDirectory, 'package.json' ), 'utf8' ) );

	return isConditionMet( os, platform.os ) && isConditionMet( cpu, platform.cpu ) && isConditionMet( libc, platform.libc );
}


/**
 * Is this a native binary, which Vite can't load without, for the current platform?
 *
 * Determined by name because the `package.json` is not available without a zip.
 */
function isRequired( name: string, {cpu, libc, os}: Platform ): boolean {
	const target = REQUIRED_BINARY.exec( name )?.groups?.target;
	if ( 'string' !== typeof target || ! `${target}-`.startsWith( `${os}-${cpu}-` ) ) {
		return false;
	}
	return 'linux' !== os || target.includes( 'musl' ) === ( 'musl' === libc );
}


/**
 * Zips are named after the unplugged directory, except for packages with peer
 * dependencies, which have a virtual directory per set of peers.
 */
function getZipPrefix( slug: string, reference: string ): string {
	const version = VIRTUAL_REFERENCE.exec( reference )?.groups?.version;
	return 'string' === typeof version ? slug.replace( VIRTUAL_SLUG, `-npm-${version}-` ) : `${slug}-`;
}


function isReady( {innerPath, slug, unpluggedDirectory}: UnpluggedPackage ): boolean {
	return existsSync( join( unpluggedDirectory, slug, innerPath, READY_MARKER ) );
}


function getMissingPackages( api: PnpApi ): UnpluggedPackage[] {
	const packages = new Map<string, UnpluggedPackage>();

	api.getAllLocators?.().forEach( locator => {
		const packageLocation = api.getPackageInformation( locator )?.packageLocation ?? '';
		const location = UNPLUGGED_LOCATION.exec( api.resolveVirtual?.( packageLocation ) ?? packageLocation )?.groups;
		if ( 'object' === typeof location ) {
			packages.set( location.slug, {
				innerPath: location.innerPath,
				name: locator.name,
				slug: location.slug,
				unpluggedDirectory: join( location.yarnDirectory, 'unplugged' ),
				zipPrefix: getZipPrefix( location.slug, locator.reference ),
			} );
		}
	} );

	return [ ...packages.values() ].filter( unplugged => ! isReady( unplugged ) );
}


/**
 * `fs.cpSync` does not support reading from a zip via PnP.
 */
function copyDirectory( source: string, destination: string ): void {
	mkdirSync( destination, {recursive: true} );

	readdirSync( source ).forEach( entry => {
		const from = join( source, entry );
		const to = join( destination, entry );
		const stats = statSync( from );
		if ( stats.isDirectory() ) {
			copyDirectory( from, to );
		} else {
			writeFileSync( to, readFileSync( from ), {mode: stats.mode} );
		}
	} );
}


/**
 * Move a complete package into place, unless another process already has.
 *
 * Windows temporarily locks new files during virus scans, so the rename is retried.
 */
function moveIntoPlace( temporary: string, unplugged: UnpluggedPackage ): void {
	const destination = join( unplugged.unpluggedDirectory, unplugged.slug );

	for ( let attempt = 1; ! isReady( unplugged ); attempt++ ) {
		try {
			if ( attempt > 1 && existsSync( destination ) ) {
				// Partial package from an interrupted install.
				renameSync( destination, join( temporary, `partial-${attempt}` ) );
			}
			renameSync( join( temporary, unplugged.slug ), destination );
		} catch ( error ) {
			if ( attempt >= RENAME_ATTEMPTS && ! isReady( unplugged ) ) {
				throw error;
			}
			Atomics.wait( new Int32Array( new SharedArrayBuffer( 4 ) ), 0, 0, RENAME_DELAY );
		}
	}
}


function extractPackage( zip: string, unplugged: UnpluggedPackage ): void {
	mkdirSync( unplugged.unpluggedDirectory, {recursive: true} );
	const temporary = mkdtempSync( join( unplugged.unpluggedDirectory, `${unplugged.slug}-` ) );
	// `mkdtemp` directories are only accessible by their owner, so move a child into place.
	const source = join( temporary, unplugged.slug );

	try {
		copyDirectory( zip, source );
		writeFileSync( join( source, unplugged.innerPath, READY_MARKER ), '' );
		moveIntoPlace( temporary, unplugged );
	} finally {
		rmSync( temporary, {force: true, recursive: true} );
	}
}


/**
 * Copy missing unplugged packages from the Yarn PnP cache, so native binaries
 * are available without running `yarn install`.
 *
 * Returns the names of packages Vite requires, which are not in the cache.
 */
export function unplug(): string[] {
	const api = ( Module as PnpModule ).findPnpApi?.( process.cwd() ) ?? null;
	if ( null === api ) {
		return [];
	}

	const missing = getMissingPackages( api );
	if ( 0 === missing.length ) {
		return [];
	}

	const platform = getPlatform();
	const cacheDirectory = join( dirname( missing[ 0 ].unpluggedDirectory ), 'cache' );
	const zips = existsSync( cacheDirectory ) ? readdirSync( cacheDirectory ) : [];

	return missing.filter( unplugged => {
		const zip = zips.find( file => file.startsWith( unplugged.zipPrefix ) && ZIP_HASHES.test( file.slice( unplugged.zipPrefix.length ) ) );
		if ( 'string' !== typeof zip ) {
			return isRequired( unplugged.name, platform );
		}

		const zipPath = join( cacheDirectory, zip );
		if ( isSupported( join( zipPath, unplugged.innerPath ), platform ) ) {
			extractPackage( zipPath, unplugged );
		}
		return false;
	} ).map( ( {name} ) => name );
}
