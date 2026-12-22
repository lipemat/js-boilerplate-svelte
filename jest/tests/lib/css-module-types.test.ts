import * as fs from 'fs';
import {basename, join, resolve} from 'path';
import cssModuleTypes from '../../../lib/css-module-types.mjs';
import {sync} from 'glob';
import type {CSSModulesOptions, UserConfig} from 'vite';


jest.mock( 'fs', () => {
	return {
		...jest.requireActual( 'fs' ),
		writeFileSync: jest.fn(),
	};
} );


async function triggerWatcher( file: string ) {
	const watcher = {
		on: jest.fn(),
	};
	// @ts-ignore
	cssModuleTypes()?.configureServer( {
		watcher,
	} );
	await watcher.on.mock.calls[ 0 ][ 1 ]( file );
}


function triggerBuild( file: string ): void {
	const config = cssModuleTypes().config as () => Pick<UserConfig, 'css'>;
	const modules = config().css?.modules as Required<Pick<CSSModulesOptions, 'getJSON'>>;
	modules.getJSON( file, {attachment: 'attachment'}, file );
}


describe( 'Format CSS Module Typings', () => {
	beforeEach( () => {
		jest.resetAllMocks();
	} );


	test( 'Empty files are not generated', async () => {
		const pcssFile = join( 'jest/fixtures/postcss-modules/default.module.pcss' );
		await triggerWatcher( pcssFile );

		expect( fs.writeFileSync ).not.toHaveBeenCalled();

		// @ts-ignore
		cssModuleTypes().config().css.modules.getJSON( pcssFile, {} );
		expect( fs.writeFileSync ).not.toHaveBeenCalled();
	} );


	test( 'Global files do not generate CSS types', async () => {
		const pcssFile = join( 'jest/fixtures/pcss/global.pcss' );
		await triggerWatcher( pcssFile );
		expect( fs.writeFileSync ).not.toHaveBeenCalled();
	} );


	test.each( sync( 'jest/fixtures/postcss-modules/source/*.pcss' ).map( pcssFile => {
		const filename = basename( pcssFile );
		const cleanFile = join( 'jest/fixtures/postcss-modules/results', filename.replace( /\.pcss$/, '.pcss.d.ts' ) );

		return {
			description: `Formats CSS types for ${filename}`,
			pcssFile,
			cleanFile,
		};
	} ) )( '$description', async ( {pcssFile, cleanFile} ) => {
		const expectedContent = fs.readFileSync( cleanFile, 'utf8' );
		await triggerWatcher( resolve( pcssFile ) );

		expect( fs.writeFileSync ).toHaveBeenCalledWith( resolve( pcssFile.replace( /\.pcss$/, '.pcss.d.ts' ) ), expectedContent );
	} );


	test( 'getJSON callback on build', async () => {
		const pcssFile = join( 'jest/fixtures/postcss-modules/source/share.pcss' );
		// @ts-ignore
		cssModuleTypes().config().css.modules.getJSON( resolve( pcssFile ), {
			yesterday: 'blue',
			today: 'red',
			tomorrow: 'green',
		} );
		expect( fs.writeFileSync ).toHaveBeenCalledWith( resolve( pcssFile.replace( /\.pcss$/, '.pcss.d.ts' ) ), fs.readFileSync( join( 'jest/fixtures/postcss-modules/results/json-callback.module.d.ts' ), 'utf8' ) );
	} );


	test.each( [
		{file: '/project/node_modules/pkg/dist/file.module.pcss'},
		{file: 'E:/project/node_modules/pkg/dist/file.module.pcss'},
		{file: 'E:\\project\\node_modules\\pkg\\dist\\file.module.pcss'},
		{file: 'node_modules/pkg/file.module.pcss'},
		{file: '/project/.yarn/cache/pkg-npm-1.0.0-abc-10c0.zip/node_modules/pkg/file.module.pcss'},
		{file: '/project/.yarn/__virtual__/pkg-virtual-abc/0/cache/pkg.zip/node_modules/pkg/file.module.pcss'},
		{file: 'E:\\project\\.yarn\\__virtual__\\pkg-virtual-abc\\0\\cache\\pkg.zip\\node_modules\\pkg\\file.module.pcss'},
	] )( 'Build does not write typings for dependency $file', ( {file} ) => {
		triggerBuild( file );

		expect( fs.writeFileSync ).not.toHaveBeenCalled();
	} );


	test.each( [
		{file: '/project/src/file.module.pcss'},
		{file: 'E:\\project\\src\\file.module.pcss'},
		{file: '/project/src/my_node_modules/file.module.pcss'},
		{file: '/project/src/node_modules_backup/file.module.pcss'},
		{file: '/project/src/node_modules.module.pcss'},
	] )( 'Build writes typings for project file $file', ( {file} ) => {
		triggerBuild( file );

		expect( fs.writeFileSync ).toHaveBeenCalledTimes( 1 );
		expect( fs.writeFileSync ).toHaveBeenCalledWith( `${file}.d.ts`, expect.stringContaining( 'attachment' ) );
	} );
} );
