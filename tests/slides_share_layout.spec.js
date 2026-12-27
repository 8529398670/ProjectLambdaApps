// The layout of a video that people share, at the sizes of phones, a tablet and a computer, and in
// every theme: the owner with the people who are there, somebody who may only read, and an export
// that somebody else makes. Each test also leaves a picture of every screen in test-results/.
import { appFrameOf , checkOf , expect , LONG , SIZES , test } from "./slides.js";
import { meeting , openFor , together } from "./slides_share.js";

for ( const [ name , { touch , ...viewport } ] of Object.entries( SIZES ) ) {
	test.describe( `on ${name}` , () => {
		test.use( { viewport , hasTouch: touch , isMobile: ( { browserName } , use ) => use( touch && browserName !== "firefox" ) } );

		test( "a shared video fits for the owner, for a reader and while somebody exports" , async ( { owner , browser , host } , info ) => {
			test.slow();
			const options = { viewport , hasTouch: touch , isMobile: touch };
			await meeting( { owner , browser , host } , "Lena" , async ( { page , other } ) => {
				const { mine , id } = await together( { owner , page , host , other } , 5 , { title: `A ${LONG}` } , "read" );
				const theirs = await openFor( page , host , id );
				await expect( theirs.locator( "#video-read-only" ) ).toBeVisible();
				await expect( mine.locator( "#video-here" ) ).toBeVisible( { timeout: 30_000 } );
				await mine.locator( ".slide-card" ).first().scrollIntoViewIfNeeded();
				await expect.poll( () => mine.locator( ".slide-card img" ).first().evaluate( ( picture ) => picture.naturalWidth ) ).toBeGreaterThan( 0 );
				await checkOf( owner , info , touch )( "owner-shared" );
				await theirs.locator( ".slide-card" ).first().scrollIntoViewIfNeeded();
				await expect.poll( () => theirs.locator( ".slide-card img" ).first().evaluate( ( picture ) => picture.naturalWidth ) ).toBeGreaterThan( 0 );
				await checkOf( page , info , touch )( "reader" );

				// Somebody exports: the others see how far it is and cannot start another one.
				const at = new Date().toISOString().replace( /\.\d+Z$/ , "Z" );
				await mine.evaluate( ( [ id , at ] ) => host.docs.set( "videos" , id , { runs: { pdf: { id: "somebody" , by: "Lena" , at , beat: at , done: 0.4 , text: "writing" } } } ) , [ id , at ] );
				await owner.reload();
				const exporting = await appFrameOf( owner );
				const reading = await openFor( page , host , id );
				await expect( exporting.locator( "#export-state" ) ).toBeVisible();
				await expect( reading.locator( "#export-state" ) ).toBeVisible();
				await checkOf( owner , info , touch )( "owner-exporting" );
				await checkOf( page , info , touch )( "reader-exporting" );
				await exporting.evaluate( ( id ) => host.docs.remove( "videos" , id , [ "/runs/pdf" ] ) , id );

				// The list marks a video that is shared.
				await exporting.locator( "#video-back" ).click();
				await expect( exporting.locator( ".row-shared" ).first() ).toBeVisible();
				await checkOf( owner , info , touch )( "list-shared" );
			} , options );
		});
	});
}
