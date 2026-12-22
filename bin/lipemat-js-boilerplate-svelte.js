#!/usr/bin/env node
'use strict';

import {sync as spawn} from 'cross-spawn';
import {createRequire} from 'node:module';

import {unplug} from '../lib/unplug.mjs';

const requireModule = createRequire( import.meta.url );

const COMMANDS = [ 'check-types', 'dist', 'start', 'unplug' ];

const args = process.argv.slice( 2 );

const scriptIndex = args.findIndex( x => COMMANDS.includes( x ) );
const command = -1 === scriptIndex ? args[ 0 ] : args[ scriptIndex ];
const nodeArgs = scriptIndex > 0 ? args.slice( 0, scriptIndex ) : [];


function unplugPackages() {
	const missing = unplug();
	if ( 0 === missing.length ) {
		return true;
	}
	console.error( `Missing from the Yarn cache: ${missing.join( ', ' )}` );
	console.error( 'Run `yarn install` to download the native binaries for this platform.' );
	return false;
}


function runScript() {
	// If the ts-node command is not available, install it globally.
	if ( spawn( 'ts-node', [ '-v' ] ).error ) {
		console.log( 'Installing ts-node globally.' );
		spawn( 'npm', [ 'install', '-g', 'ts-node' ] );
	}

	const result = spawn(
		'ts-node',
		nodeArgs
			.concat( requireModule.resolve( './' + command + '.mjs' ) )
			.concat( args.slice( scriptIndex + 1 ) ),
		{
			stdio: 'inherit',
			env: {
				...process.env,
				NODE_ENV: 'start' === command ? 'development' : 'production',
			}
		}
	);
	if ( result.error ) {
		console.error( result.error );
		process.exit( 1 );
	}
	if ( result.signal ) {
		if ( 'SIGKILL' === result.signal ) {
			console.error(
				'The build failed because the process exited too early. ' +
				'This probably means the system ran out of memory or someone called ' +
				'`kill -9` on the process.',
			);
		} else if ( 'SIGTERM' === result.signal ) {
			console.error(
				'The build failed because the process exited too early. ' +
				'Someone might have called `kill` or `killall`, or the system could ' +
				'be shutting down.',
			);
		}
		process.exit( 1 );
	}
	process.exit( result.status );
}


( async () => {
	if ( COMMANDS.includes( command ) && ! unplugPackages() ) {
		process.exit( 1 );
		return;
	}

	let result;
	switch ( command ) {
		case 'unplug':
			return;
		case 'check-types':
			process.env.LIPEMAT_SVELTE_CHECK = 'true';
			process.argv.push( '--fail-on-warnings' );
			result = await import( 'svelte-check' );
			break;
		case 'start':
		case 'dist':
			runScript();
			return;

		default:
			console.error( `Unknown command: ${command}` );
			console.error( 'Perhaps you need to update lipemat-js-boilerplate-svelte?' );
			process.exit( 1 );
	}

	if ( result.error ) {
		console.error( result.error );
		process.exit( 1 );
	}
} )();

export {};
