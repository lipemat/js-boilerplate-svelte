const mockBuild = jest.fn<Promise<void>, []>();

jest.mock( 'vite', () => ( {
	...jest.requireActual( 'vite' ),
	build: mockBuild,
} ) );


async function runDist(): Promise<void> {
	await jest.isolateModulesAsync( async () => {
		require( '../../../bin/dist.mjs' );
		await new Promise( resolve => {
			setTimeout( resolve, 0 );
		} );
	} );
}


describe( 'dist', () => {
	const originalExitCode = process.exitCode;

	beforeEach( () => {
		jest.clearAllMocks();
		jest.replaceProperty( process, 'env', {...process.env} );
		process.exitCode = undefined;
	} );

	afterEach( () => {
		jest.restoreAllMocks();
		process.exitCode = originalExitCode;
	} );


	it( 'leaves exit code alone for successful builds', async () => {
		mockBuild.mockResolvedValue();

		await runDist();

		expect( mockBuild ).toHaveBeenCalledTimes( 1 );
		expect( process.exitCode ).toBeUndefined();
	} );


	it( 'reports error and exits 1 for failed builds', async () => {
		const mockError = jest.spyOn( console, 'error' ).mockImplementation();
		const error = new Error( 'Cannot resolve entry module' );
		mockBuild.mockRejectedValue( error );

		await runDist();

		expect( mockBuild ).toHaveBeenCalledTimes( 1 );
		expect( mockError ).toHaveBeenCalledWith( error );
		expect( process.exitCode ).toBe( 1 );
	} );
} );
