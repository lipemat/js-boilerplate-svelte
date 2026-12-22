const mockCheck = jest.fn();
const mockSpawn = jest.fn( () => ( {status: 0} ) );
const mockUnplug = jest.fn<string[], []>();

jest.mock( 'svelte-check', () => {
	mockCheck( process.env.LIPEMAT_SVELTE_CHECK, [ ...process.argv ] );
	return {};
} );
jest.mock( 'cross-spawn', () => ( {sync: mockSpawn} ) );
jest.mock( '../../../lib/unplug.mjs', () => ( {unplug: mockUnplug} ) );


async function runCommand(): Promise<void> {
	await jest.isolateModulesAsync( async () => {
		require( '../../../bin/lipemat-js-boilerplate-svelte.js' );
		await Promise.resolve();
	} );
}


describe( 'lipemat-js-boilerplate-svelte', () => {
	beforeEach( () => {
		jest.clearAllMocks();
		mockUnplug.mockReturnValue( [] );
		jest.replaceProperty( process, 'env', {...process.env} );
		delete process.env.LIPEMAT_SVELTE_CHECK;
		jest.replaceProperty( process, 'argv', [ 'node', 'cli' ] );
		jest.spyOn( process, 'exit' ).mockImplementation(
			jest.fn<ReturnType<typeof process.exit>, Parameters<typeof process.exit>>(),
		);
	} );

	afterEach( () => {
		jest.restoreAllMocks();
	} );


	it.each( [ {args: []}, {args: [ '--watch' ]} ] )( 'marks checker before loading with arguments $args', async ( {args} ) => {
		process.argv.push( 'check-types', ...args );

		await runCommand();

		expect( mockCheck ).toHaveBeenCalledWith(
			'true',
			[ 'node', 'cli', 'check-types', ...args, '--fail-on-warnings' ],
		);
		expect( mockSpawn ).not.toHaveBeenCalled();
		expect( mockCheck ).toHaveBeenCalled();
		expect( process.env.LIPEMAT_SVELTE_CHECK ).not.toBeUndefined();
	} );


	it.each( [ 'start', 'dist' ] )( 'leaves %s processes unmarked', async command => {
		process.argv.push( command );

		await runCommand();

		expect( mockSpawn ).toHaveBeenCalledTimes( 2 );
		expect( mockCheck ).not.toHaveBeenCalled();
		expect( process.env.LIPEMAT_SVELTE_CHECK ).toBeUndefined();
	} );


	it.each( [
		{command: 'check-types', mockLauncher: mockCheck},
		{command: 'dist', mockLauncher: mockSpawn},
		{command: 'start', mockLauncher: mockSpawn},
	] )( 'unplugs packages before $command loads Vite', async ( {command, mockLauncher} ) => {
		process.argv.push( command );

		await runCommand();

		expect( mockUnplug ).toHaveBeenCalledTimes( 1 );
		expect( mockLauncher ).toHaveBeenCalled();
		expect( mockUnplug.mock.invocationCallOrder[ 0 ] ).toBeLessThan( mockLauncher.mock.invocationCallOrder[ 0 ] );
	} );


	it( 'only unplugs packages for unplug command', async () => {
		process.argv.push( 'unplug' );

		await runCommand();

		expect( mockUnplug ).toHaveBeenCalledTimes( 1 );
		expect( mockSpawn ).not.toHaveBeenCalled();
		expect( mockCheck ).not.toHaveBeenCalled();
		expect( process.exit ).not.toHaveBeenCalled();
	} );


	it.each( [ 'check-types', 'dist', 'start', 'unplug' ] )( 'exits %s with instructions for missing binaries', async command => {
		const mockError = jest.spyOn( console, 'error' ).mockImplementation();
		mockUnplug.mockReturnValue( [ '@rolldown/binding-win32-x64-msvc', 'lightningcss-win32-x64-msvc' ] );
		process.argv.push( command );

		await runCommand();

		const output = mockError.mock.calls.flat().join( '\n' );
		expect( output ).toContain( '@rolldown/binding-win32-x64-msvc, lightningcss-win32-x64-msvc' );
		expect( output ).toContain( 'yarn install' );
		expect( process.exit ).toHaveBeenCalledWith( 1 );
		expect( mockSpawn ).not.toHaveBeenCalled();
		expect( mockCheck ).not.toHaveBeenCalled();
	} );
} );
