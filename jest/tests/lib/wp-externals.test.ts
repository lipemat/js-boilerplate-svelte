describe( 'wp-externals Helper', () => {
	it( 'Does not change', async () => {
		const plugin = await import( '../../../lib/wp-externals.mjs' );
		expect( plugin.default() ).toMatchSnapshot();
	} );


	it( 'leaves vite-plugin-external out of production builds', async () => {
		const plugin = await import( '../../../lib/wp-externals.mjs' );
		expect( plugin.default() ).toContainEqual( expect.objectContaining( {
			name: 'vite-plugin-external',
			passed: [ expect.objectContaining( {apply: 'serve'} ) ],
		} ) );
	} );
} );
