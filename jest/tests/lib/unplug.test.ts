import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import Module from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LinkType, type PnpApi} from '@yarnpkg/pnp';
import {unplug} from '../../../lib/unplug.mjs';

type PackageFixture = {
	name: string;
	reference?: string;
	slug: string;
};

const WINDOWS_ROLLDOWN: PackageFixture = {
	name: '@rolldown/binding-win32-x64-msvc',
	slug: '@rolldown-binding-win32-x64-msvc-npm-1.3.2-ebaa5f3c2f',
};
const LINUX_ROLLDOWN: PackageFixture = {
	name: '@rolldown/binding-linux-x64-gnu',
	slug: '@rolldown-binding-linux-x64-gnu-npm-1.3.2-2c5dd2eb47',
};
const MUSL_ROLLDOWN: PackageFixture = {
	name: '@rolldown/binding-linux-x64-musl',
	slug: '@rolldown-binding-linux-x64-musl-npm-1.3.2-2bc14ce7c2',
};
const WINDOWS_LIGHTNINGCSS: PackageFixture = {
	name: 'lightningcss-win32-x64-msvc',
	slug: 'lightningcss-win32-x64-msvc-npm-1.33.0-1a0c44c7e8',
};
const NODE_GYP: PackageFixture = {
	name: 'node-gyp',
	slug: 'node-gyp-npm-13.1.0-f9d5b0b5a3',
};

const {arch: ORIGINAL_ARCH, platform: ORIGINAL_PLATFORM} = process;

let project: string;
let cache: string;
let unplugged: string;


function packageDirectory( {name, slug}: PackageFixture ): string {
	return join( unplugged, slug, 'node_modules', name );
}


/**
 * PnP exposes zips to `node:fs` as directories, so a directory stands in for the zip.
 */
function cachePackage( {name, slug}: PackageFixture, conditions: object = {} ): void {
	const directory = join( cache, `${slug}-10c0.zip`, 'node_modules', name );
	mkdirSync( join( directory, 'dist' ), {recursive: true} );
	writeFileSync( join( directory, 'package.json' ), JSON.stringify( {name, ...conditions} ) );
	writeFileSync( join( directory, 'dist', 'binding.node' ), Buffer.from( [ 0, 255, 128 ] ) );
}


function installPackage( fixture: PackageFixture, file: string ): void {
	mkdirSync( packageDirectory( fixture ), {recursive: true} );
	writeFileSync( join( packageDirectory( fixture ), file ), '' );
}


function usePnp( packages: PackageFixture[] ): void {
	const locations = new Map( packages.map( fixture => [ fixture.name, packageDirectory( fixture ) + '/' ] ) );
	const references = new Map( packages.map( ( {name, reference} ) => [ name, reference ] ) );
	locations.set( 'svelte', join( cache, 'svelte-npm-5.57.2-abc-10c0.zip', 'node_modules', 'svelte' ) + '/' );

	const api: Pick<PnpApi, 'getAllLocators' | 'getPackageInformation' | 'resolveVirtual'> = {
		getAllLocators: () => [ ...locations.keys() ].map( name => ( {name, reference: references.get( name ) ?? 'npm:1.0.0'} ) ),
		getPackageInformation: ( {name} ) => ( {
			discardFromLookup: false,
			linkType: LinkType.HARD,
			packageDependencies: new Map(),
			packageLocation: locations.get( name ?? '' ) ?? '',
			packagePeers: new Set(),
		} ),
		resolveVirtual: () => null,
	};

	Object.assign( Module, {
		findPnpApi: ( lookupSource: string ) => ( project === lookupSource ? api : null ),
	} );
}


function setPlatform( platform: NodeJS.Platform, arch: NodeJS.Architecture, glibcVersionRuntime?: string ): void {
	// Read-only, so not supported by `jest.replaceProperty`.
	Object.defineProperties( process, {
		arch: {configurable: true, enumerable: true, value: arch},
		platform: {configurable: true, enumerable: true, value: platform},
	} );
	jest.spyOn( process.report, 'getReport' ).mockReturnValue( {header: {glibcVersionRuntime}} );
}


beforeEach( () => {
	project = mkdtempSync( join( tmpdir(), 'unplug-test-' ) );
	cache = join( project, '.yarn', 'cache' );
	unplugged = join( project, '.yarn', 'unplugged' );
	mkdirSync( cache, {recursive: true} );
	jest.spyOn( process, 'cwd' ).mockReturnValue( project );
	setPlatform( 'win32', 'x64' );
} );

afterEach( () => {
	setPlatform( ORIGINAL_PLATFORM, ORIGINAL_ARCH );
	jest.restoreAllMocks();
	Reflect.deleteProperty( Module, 'findPnpApi' );
	rmSync( project, {recursive: true, force: true} );
} );


describe( 'unplug', () => {
	it( 'copies every missing package to its unplugged location', () => {
		cachePackage( WINDOWS_ROLLDOWN, {os: [ 'win32' ], cpu: [ 'x64' ]} );
		cachePackage( NODE_GYP );
		usePnp( [ WINDOWS_ROLLDOWN, NODE_GYP ] );

		expect( unplug() ).toEqual( [] );

		expect( readdirSync( unplugged ).sort() ).toEqual( [ WINDOWS_ROLLDOWN.slug, NODE_GYP.slug ] );
		expect( readFileSync( join( packageDirectory( WINDOWS_ROLLDOWN ), 'dist', 'binding.node' ) ) )
			.toEqual( Buffer.from( [ 0, 255, 128 ] ) );
		expect( JSON.parse( readFileSync( join( packageDirectory( NODE_GYP ), 'package.json' ), 'utf8' ) ) )
			.toEqual( {name: 'node-gyp'} );
	} );


	it( 'marks extracted packages as installed for Yarn', () => {
		cachePackage( NODE_GYP );
		usePnp( [ NODE_GYP ] );

		unplug();

		expect( existsSync( join( packageDirectory( NODE_GYP ), '.ready' ) ) ).toBe( true );
	} );


	it( 'leaves installed packages unchanged', () => {
		cachePackage( NODE_GYP );
		usePnp( [ NODE_GYP ] );
		installPackage( NODE_GYP, '.ready' );

		unplug();

		expect( readdirSync( packageDirectory( NODE_GYP ) ) ).toEqual( [ '.ready' ] );
	} );


	it( 'replaces partial packages', () => {
		cachePackage( NODE_GYP );
		usePnp( [ NODE_GYP ] );
		installPackage( NODE_GYP, 'partial.js' );

		unplug();

		expect( readdirSync( packageDirectory( NODE_GYP ) ).sort() ).toEqual( [ '.ready', 'dist', 'package.json' ] );
		expect( readdirSync( unplugged ) ).toEqual( [ NODE_GYP.slug ] );
	} );


	it( 'copies packages with peer dependencies', () => {
		cachePackage( {name: '@swc/core', slug: '@swc-core-npm-1.9.0-beta.1-aaaaaaaaaa'}, {version: '1.9.0-beta.1'} );
		cachePackage( {name: '@swc/core', slug: '@swc-core-npm-1.9.0-bbbbbbbbbb'}, {version: '1.9.0'} );
		const virtual: PackageFixture = {
			name: '@swc/core',
			reference: 'virtual:506fc092#npm:1.9.0',
			slug: '@swc-core-virtual-0123456789',
		};
		usePnp( [ virtual ] );

		expect( unplug() ).toEqual( [] );

		expect( readdirSync( unplugged ) ).toEqual( [ virtual.slug ] );
		expect( JSON.parse( readFileSync( join( packageDirectory( virtual ), 'package.json' ), 'utf8' ) ) )
			.toEqual( {name: '@swc/core', version: '1.9.0'} );
	} );


	it( 'leaves nothing behind after failed copy', () => {
		cachePackage( NODE_GYP );
		usePnp( [ NODE_GYP ] );
		// Writing the marker fails when a directory has its name.
		mkdirSync( join( cache, `${NODE_GYP.slug}-10c0.zip`, 'node_modules', 'node-gyp', '.ready' ) );

		expect( () => unplug() ).toThrow( 'EISDIR' );

		expect( readdirSync( unplugged ) ).toEqual( [] );
	} );


	describe( 'platform filtering', () => {
		const CASES: Array<{
			title: string;
			conditions: object;
			platform: Parameters<typeof setPlatform>;
			extracted: boolean;
		}> = [
			{title: 'matching os and cpu', conditions: {os: [ 'win32' ], cpu: [ 'x64' ]}, platform: [ 'win32', 'x64' ], extracted: true},
			{title: 'different os', conditions: {os: [ 'linux' ]}, platform: [ 'win32', 'x64' ], extracted: false},
			{title: 'different cpu', conditions: {os: [ 'win32' ], cpu: [ 'arm64' ]}, platform: [ 'win32', 'x64' ], extracted: false},
			{title: 'string condition', conditions: {os: 'linux'}, platform: [ 'win32', 'x64' ], extracted: false},
			{title: 'excluded os', conditions: {os: [ '!win32' ]}, platform: [ 'win32', 'x64' ], extracted: false},
			{title: 'another excluded os', conditions: {os: [ '!darwin' ]}, platform: [ 'win32', 'x64' ], extracted: true},
			{title: 'any os', conditions: {os: [ 'any' ]}, platform: [ 'win32', 'x64' ], extracted: true},
			{title: 'glibc on glibc', conditions: {os: [ 'linux' ], libc: [ 'glibc' ]}, platform: [ 'linux', 'x64', '2.39' ], extracted: true},
			{title: 'musl on glibc', conditions: {os: [ 'linux' ], libc: [ 'musl' ]}, platform: [ 'linux', 'x64', '2.39' ], extracted: false},
			{title: 'musl on musl', conditions: {os: [ 'linux' ], libc: [ 'musl' ]}, platform: [ 'linux', 'x64' ], extracted: true},
			{title: 'glibc on musl', conditions: {os: [ 'linux' ], libc: [ 'glibc' ]}, platform: [ 'linux', 'x64' ], extracted: false},
		];

		it.each( CASES )( 'extracts package with $title: $extracted', ( {conditions, platform, extracted} ) => {
			setPlatform( ...platform );
			cachePackage( NODE_GYP, conditions );
			usePnp( [ NODE_GYP ] );

			expect( unplug() ).toEqual( [] );

			expect( existsSync( packageDirectory( NODE_GYP ) ) ).toBe( extracted );
		} );
	} );


	describe( 'missing zips', () => {
		const PACKAGES = [ WINDOWS_ROLLDOWN, WINDOWS_LIGHTNINGCSS, LINUX_ROLLDOWN, MUSL_ROLLDOWN, NODE_GYP ];
		const CASES: Array<{
			title: string;
			platform: Parameters<typeof setPlatform>;
			missing: string[];
		}> = [
			{title: 'Windows', platform: [ 'win32', 'x64' ], missing: [ WINDOWS_ROLLDOWN.name, WINDOWS_LIGHTNINGCSS.name ]},
			{title: 'Linux with glibc', platform: [ 'linux', 'x64', '2.39' ], missing: [ LINUX_ROLLDOWN.name ]},
			{title: 'Linux with musl', platform: [ 'linux', 'x64' ], missing: [ MUSL_ROLLDOWN.name ]},
			{title: 'another cpu', platform: [ 'win32', 'arm64' ], missing: []},
		];

		it.each( CASES )( 'returns $missing for $title', ( {platform, missing} ) => {
			setPlatform( ...platform );
			usePnp( PACKAGES );

			expect( unplug() ).toEqual( missing );
		} );


		it( 'returns missing binaries without a cache directory', () => {
			rmSync( cache, {recursive: true} );
			usePnp( [ WINDOWS_ROLLDOWN ] );

			expect( unplug() ).toEqual( [ WINDOWS_ROLLDOWN.name ] );
		} );


		it( 'ignores zip of another version', () => {
			cachePackage( {...WINDOWS_ROLLDOWN, slug: '@rolldown-binding-win32-x64-msvc-npm-1.2.19-2396f1f6eb'} );
			usePnp( [ WINDOWS_ROLLDOWN ] );

			expect( unplug() ).toEqual( [ WINDOWS_ROLLDOWN.name ] );
			expect( existsSync( unplugged ) ).toBe( false );
		} );


		it( 'accepts installed binaries', () => {
			usePnp( [ WINDOWS_ROLLDOWN ] );
			installPackage( WINDOWS_ROLLDOWN, '.ready' );

			expect( unplug() ).toEqual( [] );
		} );
	} );


	describe( 'projects without PnP', () => {
		it( 'skips extraction outside PnP runtime', () => {
			cachePackage( WINDOWS_ROLLDOWN );

			expect( unplug() ).toEqual( [] );

			expect( existsSync( unplugged ) ).toBe( false );
		} );


		it( 'skips extraction outside PnP project', () => {
			cachePackage( WINDOWS_ROLLDOWN );
			usePnp( [ WINDOWS_ROLLDOWN ] );
			jest.spyOn( process, 'cwd' ).mockReturnValue( tmpdir() );

			expect( unplug() ).toEqual( [] );

			expect( existsSync( unplugged ) ).toBe( false );
		} );
	} );
} );
