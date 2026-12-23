import {importFresh} from '../../helpers/imports';
import type {Plugin, UserConfig} from 'vite';
import {getPostCssConfig} from '../../../helpers/postcss.mjs';
import postCssPlugin from '../../../lib/postcss-plugin.js';
import * as PostCSS from 'postcss';

interface SourceMapCase {
	env: 'development' | 'production';
	enabled: boolean;
}

const SOURCE_MAP_CASES: SourceMapCase[] = [
	{env: 'development', enabled: true},
	{env: 'production', enabled: false},
];


async function getViteConfig( env: SourceMapCase['env'] ): Promise<UserConfig> {
	process.env.NODE_ENV = env;
	const {config} = postCssPlugin();
	if ( 'function' !== typeof config ) {
		throw new Error( 'The plugin has no config hook.' );
	}
	const context = {} as ThisParameterType<typeof config>;
	return await config.call( context, {}, {command: 'serve', mode: env} ) ?? {};
}


describe( 'postcss-plugin', () => {
	afterEach( () => {
		process.env.NODE_ENV = 'development';
	} );

	it( 'Does not change unexpectedly - Dev', async () => {
		const plugin = await importFresh<() => Plugin>( './lib/postcss-plugin.js' );
		expect( plugin() ).toMatchSnapshot( 'plugin' );

		// @ts-expect-error Could be undefined.
		expect( plugin().config() ).toMatchSnapshot( 'config' );
	} );


	it( 'Does not change unexpectedly - Dist', async () => {
		process.env.NODE_ENV = 'production';
		const plugin = await importFresh<() => Plugin>( './lib/postcss-plugin.js' );
		expect( plugin() ).toMatchSnapshot( 'plugin' );

		// @ts-expect-error Could be undefined.
		expect( plugin().config() ).toMatchSnapshot( 'config' );
	} );


	it( 'Has the clean plugin - default', async () => {
		process.env.NODE_ENV = 'production';
		const plugin = getPostCssConfig();
		const names = plugin.plugins?.map( ( plug: PostCSS.AcceptedPlugin ) => {
			if ( 'postcssPlugin' in plug ) {
				return plug.postcssPlugin;
			}
			return 'unknown';
		} );
		expect( names ).toContain( 'clean' );
	} );


	it.each( SOURCE_MAP_CASES )( 'sets CSS source maps to $enabled in $env', async ( {env, enabled} ) => {
		const {dev} = await getViteConfig( env );
		expect( dev ).toEqual( {sourcemap: {css: enabled}} );
	} );


	it.each( SOURCE_MAP_CASES )( 'omits deprecated `css.devSourcemap` in $env', async ( {env} ) => {
		const {css} = await getViteConfig( env );
		expect( css ).toHaveProperty( 'postcss' );
		expect( css ).not.toHaveProperty( 'devSourcemap' );
	} );


	it.each( SOURCE_MAP_CASES )( 'leaves inline source map out of CSS in $env', async ( {env} ) => {
		const {css} = await getViteConfig( env );
		const {plugins, ...options} = css?.postcss as Exclude<NonNullable<UserConfig['css']>['postcss'], string | undefined>;
		const result = await PostCSS.default( plugins ).process( '.a { color: red; }', {
			...options,
			from: 'Component.svelte',
		} );
		expect( result.css ).toContain( 'red' );
		expect( result.css ).not.toContain( 'sourceMappingURL' );
	} );
} );
