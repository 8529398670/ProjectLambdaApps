// The layout of every screen of the slides, at the sizes of phones, a tablet and a computer. Each
// test also leaves a picture of every screen in test-results/.
import { addVideo , checkOf , expect , lecture , LONG , openSlides , SIZES , test } from "./slides.js";

for ( const [ name , { touch , ...viewport } ] of Object.entries( SIZES ) ) {
	test.describe( `on ${name}` , () => {
		test.use( { viewport , hasTouch: touch , isMobile: ( { browserName } , use ) => use( touch && browserName !== "firefox" ) } );

		test( "every screen of the slides fits" , async ( { owner } , info ) => {
			const check = checkOf( owner , info , touch );
			const frame = await openSlides( owner );
			await check( "empty" );
			await frame.evaluate( async ( title ) => { await host.docs.create( "videos" , { title } ); } , `A ${LONG}` );
			await addVideo( frame , lecture().file );
			await expect( frame.locator( ".slide-card" ) ).toHaveCount( lecture().starts.length , { timeout: 45_000 } );
			await expect.poll( () => frame.locator( ".slide-card img" ).first().evaluate( ( picture ) => picture.naturalWidth ) ).toBeGreaterThan( 0 );
			await check( "video" );
			await frame.locator( ".slide-card" ).nth( 2 ).click();
			await expect.poll( () => frame.locator( "#slide-picture" ).evaluate( ( picture ) => picture.naturalWidth ) ).toBeGreaterThan( 0 );
			await check( "slide" );
			await frame.locator( "#slide-back" ).click();
			await frame.locator( "#video-back" ).click();
			await expect( frame.locator( "#list" ) ).toBeVisible();
			await expect( frame.locator( ".row-button" ) ).toHaveCount( 2 );
			await check( "list" );
			await frame.locator( ".row-button" , { hasText: LONG } ).click();
			await expect( frame.locator( "#video-choose" ) ).toBeVisible();
			await check( "stopped" );
		} );
	} );
}
