// The layout of every screen of the slides, at the sizes of phones, a tablet and a computer. Each
// test also leaves a picture of every screen in test-results/.
import { addVideo , appFrameOf , checkOf , expect , lecture , LONG , openDeck , openSlides , SIZES , test } from "./slides.js";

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
			await frame.locator( ".slide-open" ).nth( 2 ).click();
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
		});

		test( "every screen of picking, cropping and exporting fits" , async ( { owner } , info ) => {
			const check = checkOf( owner , info , touch );
			const made = { pages: 1234 , size: "picture" , made_at: "2026-12-24T22:47:00Z" };
			const { frame , files } = await openDeck( owner , 5 , {
				title: `A ${LONG}`,
				crop: { left: 0.1 , top: 0.1 , width: 0.6 , height: 0.7 },
				crop_suggested: { left: 0 , top: 0 , width: 0.8 , height: 1 },
			});
			const id = await frame.evaluate( () => host.view.split( "/" )[ 2 ] );
			await frame.evaluate( async ( [ id , left_out , made ] ) => {
				const { id: file } = await host.files.put( "videos" , id , new Blob( [ "%PDF" ] ) , { name: "a.pdf" } );
				await host.files.delete( file , { forGood: true } );
				await host.docs.set( "videos" , id , { left_out , exports: { pdf: { file , ...made } , pptx: { file , ...made } } , google: { of: file , link: "https://docs.google.com/presentation/d/one/edit" } , site: { address: `https://slides.example.com/s/${"a".repeat( 22 )}/` , front: true , front_address: "https://slides.example.com/" } } );
			} , [ id , files.slice( 1 , 3 ) , made ] );
			await owner.reload();
			const again = await appFrameOf( owner );
			await expect( again.locator( "#video-files li" ) ).toHaveCount( 2 );
			await again.locator( ".slide-card" ).first().scrollIntoViewIfNeeded();
			await expect.poll( () => again.locator( ".slide-card img" ).first().evaluate( ( picture ) => picture.naturalWidth ) ).toBeGreaterThan( 0 );
			await check( "picked" );
			await again.locator( "#video-export" ).click();
			await expect( again.locator( "#export-count" ) ).toBeVisible();
			await check( "export" );
			await again.locator( "#export" ).getByRole( "button" , { name: "Cancel" } ).click();
			await again.locator( ".file-save" ).first().click();
			await expect( again.locator( ".host-message" ) ).toContainText( "not there any more" );
			await check( "no-file" );
			await again.locator( ".slide-open" ).nth( 1 ).click();
			await expect.poll( () => again.locator( "#slide-picture" ).evaluate( ( picture ) => picture.naturalWidth ) ).toBeGreaterThan( 0 );
			await check( "left-out" );
			await again.locator( "#slide-back" ).click();
			await again.locator( "#video-crop" ).click();
			await expect.poll( () => again.locator( "#crop-picture" ).evaluate( ( picture ) => picture.naturalWidth ) ).toBeGreaterThan( 0 );
			await check( "crop" );
		});
	});
}
