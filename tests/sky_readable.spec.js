// Sky in the browser: zones on the map, flights that come over them, and a zone that goes along. The
// host can read the zones, because watch-sky has to.
import { expect , forgetNames , invite , join , test , undoing } from "../../ProjectLambda/tests/browser/fixtures.js";
import { checkOf , LONG , SIZES } from "../../ProjectLambda/tests/browser/fits.js";
import { call , fly , notices , openSky , plain , ready , run , skyRepo , turn } from "./sky_app.js";

const HOME = { lat: 40.65 , lon: -73.8 };
const MILE = 1 / 60;
// One that comes from the north at 300 knots, so many seconds before it is over the middle.
const coming = ( hex , seconds , { lat , lon } = HOME ) => ( { hex , flight: hex.toUpperCase() , lat: lat + 300 / 3600 * seconds * MILE , lon , track: 180 , gs: 300 , alt_baro: 4000 } );

test.use( { isReadable: true , isAlone: "sky" , more: skyRepo() , permissions: [ "geolocation" ] , geolocation: { latitude: HOME.lat , longitude: HOME.lon , accuracy: 5 } } );
test.beforeEach( ( { context } ) => plain( context ) );

const rows = ( frame ) => frame.locator( "#list-zones .row-button" );
const seen = ( frame ) => frame.locator( "#map" ).evaluate( ( { dataset } ) => ( dataset.aircraft ?? "" ).split( " " ).filter( Boolean ).sort() );
const clear = async ( frame ) => { for ( const id of await run( frame , () => host.docs.list( "zones" ).then( ( all ) => all.map( ( { id } ) => id ) ) ) ) await call( frame , { action: "delete" , zone: id } ); };

test( "a zone is put on the map, changed, deleted and brought back" , async ( { owner , host } ) => {
	await ready( owner );
	const frame = await openSky( owner , host , "/new" );
	await frame.getByRole( "button" , { name: "Save" } ).click();
	await expect( frame.locator( "#name-field" ) ).toContainText( "Give it a name." );
	await frame.getByLabel( "Name" ).fill( "Home" );
	await frame.getByRole( "button" , { name: "Save" } ).click();
	await expect( frame.locator( "#place-text" ) ).toHaveClass( /text-danger/ );
	await frame.locator( "#map canvas" ).click( { position: { x: 200 , y: 300 } } );
	await expect( frame.locator( "#place-text" ) ).toContainText( "The middle is at" );
	await expect( frame.locator( "#map-hint" ) ).toBeHidden();
	await frame.getByLabel( "From the middle to the edge" ).selectOption( "5000" );
	await frame.getByLabel( "Aircraft that count" ).selectOption( "5000" );
	await frame.getByRole( "button" , { name: "Save" } ).click();
	await expect( rows( frame ) ).toHaveText( [ /Home.*5 km \(3\.1 mi\), 3 minutes ahead, below 5,000 ft/ ] );
	await expect( frame.locator( "#map" ) ).toHaveAttribute( "data-zones" , "1" );

	await rows( frame ).click();
	await frame.getByLabel( "Name" ).fill( "Garden" );
	await frame.getByLabel( "Tell me about" ).uncheck();
	await frame.getByRole( "button" , { name: "Save" } ).click();
	await expect( rows( frame ) ).toHaveText( [ /Garden.*Off/ ] );
	// That somebody looks is no step that can be undone.
	expect( await call( frame , { action: "look" } ) ).toEqual( {} );
	expect( ( await undoing( owner ) ).done ).toBeTruthy();
	await expect( rows( frame ) ).toHaveText( [ /Home.*5 km/ ] );
	await undoing( owner , "redo" );
	await expect( rows( frame ) ).toHaveText( [ /Garden.*Off/ ] );

	// The undo went to where the change was made.
	await expect( frame.getByLabel( "Name" ) ).toHaveValue( "Garden" );
	await frame.getByRole( "button" , { name: "Delete" } ).click();
	await expect( rows( frame ) ).toHaveCount( 0 );
	await undoing( owner );
	await expect( rows( frame ) ).toHaveText( [ /Garden.*Off/ ] );
	await clear( frame );
});

test( "each is told once of what comes over their own zone, and sees nothing of others" , async ( { owner , browser , host } ) => {
	test.setTimeout( 240_000 );
	await forgetNames( owner );
	const link = await invite( owner , host );
	const context = await browser.newContext();
	try {
		await plain( context );
		const bea = await context.newPage();
		await join( bea , link , "Bea" );
		await owner.evaluate( () => Letting.vouch() );
		await ready( owner );
		const mine = await openSky( owner , host );
		const other = await openSky( bea , host );
		const far = { lat: 51.47 , lon: -0.45 };
		const { zone } = await call( mine , { action: "save" , name: "Home" , ...HOME } );
		const hers = ( await call( other , { action: "save" , name: "Her garden" , ...far } ) ).zone;
		// Nobody changes or sees a zone of somebody else, and nobody writes around the lambda.
		expect( await call( other , { action: "save" , zone , name: "Mine" } ) ).toBe( "not_found" );
		expect( await call( other , { action: "delete" , zone } ) ).toBe( "not_found" );
		expect( await run( other , ( id ) => host.docs.get( "zones" , id ) , zone ) ).toBe( "not_found" );
		expect( typeof await run( other , ( id ) => host.docs.delete( "zones" , id ) , hers ) ).toBe( "string" );
		// Nobody watches yet, and the page says so.
		await expect( mine.locator( "#problem" ) ).toContainText( "Nobody watches the sky" , { timeout: 50_000 } );

		await fly( mine , [ coming( "aa1" , 100 ) , coming( "bb2" , 100 , far ) , { ...coming( "cc3" , 100 ) , track: 0 } ] );
		await turn( owner , true );
		await expect.poll( () => seen( mine ) , { timeout: 40_000 } ).toEqual( [ "aa1" , "cc3" ] );
		await expect( mine.locator( "#problem" ) ).toBeHidden();
		await expect( mine.locator( "#coming-list li" ) ).toHaveText( [ /AA1.*Home, 1 minute|AA1.*Home, now/ ] );
		await expect.poll( () => seen( other ) , { timeout: 20_000 } ).toEqual( [ "bb2" ] );
		const told = async ( page ) => ( await notices( page ) ).map( ( one ) => JSON.stringify( one ) );
		await expect.poll( async () => ( await told( owner ) ).length , { timeout: 20_000 } ).toBe( 1 );
		const [ first ] = await told( owner );
		expect( first ).toMatch( /AA1 over Home in \d+ seconds/ );
		expect( first ).toContain( "from the north, at 4,000 feet" );
		await expect.poll( async () => ( await told( bea ) ).length , { timeout: 20_000 } ).toBe( 1 );
		expect( ( await told( bea ) )[ 0 ] ).toContain( "BB2 over Her garden" );
		const all = ( frame ) => run( frame , async () => JSON.stringify( [ await host.docs.list( "zones" ) , await host.docs.list( "aircraft" ) ] ) );
		expect( await all( mine ) ).not.toMatch( /Her garden|bb2/ );
		expect( await all( other ) ).not.toMatch( /"Home"|"aa1"/ );

		// The service is gone, then answers something wrong, and then is back.
		await fly( mine , [ coming( "aa1" , 60 ) , coming( "dd4" , 170 ) ] , "gone" );
		await expect( mine.locator( "#problem" ) ).toContainText( "adsb.fi" , { timeout: 40_000 } );
		await fly( mine , [ coming( "aa1" , 60 ) , coming( "dd4" , 170 ) ] , "wrong" );
		await expect( mine.locator( "#problem" ) ).toContainText( "adsb.fi" );
		await fly( mine , [ coming( "aa1" , 60 ) , coming( "dd4" , 170 ) ] );
		await expect.poll( async () => ( await told( owner ) ).length , { timeout: 60_000 } ).toBe( 2 );
		expect( ( await told( owner ) ).filter( ( one ) => one.includes( "AA1" ) ) ).toHaveLength( 1 );
		await expect( mine.locator( "#problem" ) ).toBeHidden();
		await clear( mine );
		await clear( other );
	} finally {
		await context.close();
	}
});

test( "a zone goes with somebody who drives" , async ( { owner , context , host } ) => {
	test.setTimeout( 120_000 );
	await ready( owner );
	let frame = await openSky( owner , host );
	await call( frame , { action: "save" , name: "Me" , follows: true , radius: 1000 , minutes: 2 } );
	const ahead = { lat: HOME.lat + 0.1 , lon: HOME.lon };
	await fly( frame , [ { ...coming( "ee5" , 90 , ahead ) , track: 180 } ] );
	await turn( owner , true );
	await frame.locator( "#follow-button" ).click();
	await owner.getByRole( "button" , { name: "Allow" , exact: true } ).click();
	await expect( frame.locator( "#follow-button" ) ).toHaveText( "Stop going with me" );
	await expect( frame.locator( "#map" ) ).toHaveAttribute( "data-zones" , "1" );
	for ( let step = 1; step <= 10; step++ ) {
		await context.setGeolocation( { latitude: HOME.lat + step / 100 , longitude: HOME.lon , accuracy: 5 } );
		await owner.waitForTimeout( 300 );
	}
	await expect.poll( () => seen( frame ) , { timeout: 40_000 } ).toEqual( [ "ee5" ] );
	await expect( frame.locator( "#coming-list li" ) ).toHaveText( [ /EE5.*Me/ ] , { timeout: 30_000 } );
	// The place itself is in no zone, and a press ends it.
	expect( await run( frame , async () => JSON.stringify( await host.docs.list( "zones" ) ) ) ).not.toMatch( /"lat"/ );
	await frame.locator( "#follow-button" ).click();
	await expect( frame.locator( "#map" ) ).toHaveAttribute( "data-zones" , "0" );
	await turn( owner , false );
	await clear( frame );
});

for ( const [ size , { touch , ...viewport } ] of Object.entries( SIZES ) ) {
	test.describe( size , () => {
		test.use( { viewport , hasTouch: touch } );

		test( "everything fits" , async ( { owner , host } , info ) => {
			test.slow();
			await ready( owner );
			const check = checkOf( owner , info , touch );
			let frame = await openSky( owner , host );
			await clear( frame );
			await expect( frame.locator( "#list-empty" ) ).toBeVisible();
			await check( "empty" );
			await call( frame , { action: "save" , name: LONG , ...HOME , below: 5000 } );
			const { zone } = await call( frame , { action: "save" , name: "Me" , follows: true } );
			await expect( rows( frame ) ).toHaveCount( 2 );
			await check( "list" );
			frame = await openSky( owner , host , `/zone/${zone}` );
			await check( "follows" );
			frame = await openSky( owner , host , "/new" );
			await check( "new" );
			await clear( frame );
		});
	});
}
