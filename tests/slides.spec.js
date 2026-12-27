import { mkdirSync , writeFileSync } from "node:fs";
import path from "node:path";
import { addVideo , appFrameOf , breakCalls , expect , expectSlides , FOUND , lecture , LONGER , mendCalls , message , openSlides , refuseCalls , stopInTheMiddle , test } from "./slides.js";

const cards = ( frame ) => frame.locator( ".slide-card" );

test( "a video becomes its slides" , async ( { owner } ) => {
	const { file , starts } = lecture();
	let frame = await openSlides( owner );
	await expect( frame.locator( "#list-empty" ) ).toBeVisible();
	await addVideo( frame , file );
	await expect( frame.locator( "#video-title" ) ).toHaveText( "A lecture" );
	await expectSlides( frame );
	await expect( frame.locator( "#video-state-text" ) ).toHaveText( `Slides: ${starts.length}` );

	await cards( frame ).nth( 1 ).locator( ".slide-open" ).click();
	const picture = frame.locator( "#slide-picture" );
	await expect.poll( () => picture.evaluate( ( shown ) => shown.naturalWidth ) ).toBe( 640 );
	const download = owner.waitForEvent( "download" );
	await frame.locator( "#slide-save" ).click();
	expect( ( await download ).suggestedFilename() ).toBe( "A lecture 2.jpg" );
	await owner.reload();
	frame = await appFrameOf( owner );
	await expect( frame.locator( "#slide-title" ) ).toContainText( "Slide 2," );
	await frame.locator( "#slide-before" ).click();
	await expect( frame.locator( "#slide-title" ) ).toContainText( "Slide 1," );
	await expect( frame.locator( "#slide-before" ) ).toBeDisabled();
	await frame.locator( "#slide-back" ).click();
	await expect( cards( frame ) ).toHaveCount( starts.length );

	await frame.locator( "#video-delete" ).click();
	await expect( frame.locator( "#list-empty" ) ).toBeVisible();
	await expect( message( frame ) ).toContainText( "Video deleted." );
	await message( frame ).getByRole( "button" , { name: "Undo" } ).click();
	await frame.locator( ".row-button" ).click();
	await expect( cards( frame ) ).toHaveCount( starts.length );
});

test( "the page is closed while the job runs" , async ( { owner } ) => {
	const { file , starts } = lecture();
	const frame = await openSlides( owner );
	await addVideo( frame , file );
	// The job of this video, because there are others on the same host.
	const jobs = () => frame.evaluate( async () => ( await host.jobs( { doc: { collection: "videos" , id: host.view.split( "/" )[ 2 ] } , limit: 1 } ) ).items.length );
	await expect.poll( jobs , FOUND ).toBe( 1 );
	await owner.goto( "/" );
	await owner.goto( "/slides" );
	const again = await appFrameOf( owner );
	await expect( again.locator( ".row-state" ) ).toHaveText( `Slides: ${starts.length}` , FOUND );
});

test( "a file that is not a video" , async ( { owner } , info ) => {
	const frame = await openSlides( owner );
	const [ text , fake ] = [ "notes.txt" , "fake.mp4" ].map( ( name ) => path.join( info.outputDir , name ) );
	mkdirSync( info.outputDir , { recursive: true } );
	for ( const file of [ text , fake ] ) writeFileSync( file , "Only a text." );
	await frame.locator( "#choose" ).setInputFiles( text );
	await expect( message( frame ) ).toHaveText( "That is not a video." );
	await addVideo( frame , fake );
	await expect( frame.locator( "#video-failed" ) ).toHaveText( "This file is not a video that can be read." , FOUND );
	// It says so after a reload too.
	await owner.reload();
	await expect( ( await appFrameOf( owner ) ).locator( "#video-failed" ) ).toHaveText( "This file is not a video that can be read." , FOUND );
});

test( "an upload that stops goes on with the same file" , async ( { owner } ) => {
	const { file , starts } = lecture();
	let frame = await openSlides( owner );
	// Everything is there but the end.
	await breakCalls( owner , "^files\\.finish$" );
	await addVideo( frame , file );
	await expect( frame.locator( "#video-progress" ) ).toHaveJSProperty( "value" , 100 , FOUND );
	await owner.reload();
	frame = await appFrameOf( owner );
	await mendCalls( owner );
	await expect( frame.locator( "#video-choose" ) ).toBeVisible();
	await frame.locator( "#choose" ).evaluate( ( field ) => { field.click = () => {}; } );
	await frame.locator( "#video-choose" ).click();
	await frame.locator( "#choose" ).setInputFiles( file );
	await expect( cards( frame ) ).toHaveCount( starts.length , FOUND );
});

test( "the host stops in the middle" , async ( { owner , host } ) => {
	const frame = await stopInTheMiddle( owner , host );
	// Nobody else has the key of the video, so it has to be started again. Where the owner lets the
	// host open everything, the job goes on by itself.
	if ( process.env.TEST_LEVEL !== "convenient" ) {
		await expect( frame.locator( "#video-failed" ) ).toBeVisible( FOUND );
		await frame.locator( "#video-find" ).click();
	}
	await expectSlides( frame , lecture( LONGER ) );
});

// A video that was only made as a doc, so that these tests need no lecture.
async function openVideo( owner ) {
	const frame = await openSlides( owner );
	await frame.evaluate( () => host.docs.create( "videos" , { title: "Mine" } ) );
	await owner.goto( "/slides" );
	const again = await appFrameOf( owner );
	await again.locator( ".row-button" ).first().click();
	await expect( again.locator( "#video-delete" ) ).toBeVisible();
	return again;
}

const videos = ( frame ) => frame.evaluate( async () => ( await host.docs.list( "videos" ) ).length );

test( "a video that was not deleted says so, is there again, and can be tried again" , async ( { owner } ) => {
	const frame = await openVideo( owner );
	await refuseCalls( owner , "^docs\\.(delete|batch)$" );
	await frame.locator( "#video-delete" ).click();
	await expect( message( frame ) ).toContainText( "The video was not deleted." );
	await expect( frame.locator( ".row-button" ) ).toHaveCount( 1 );
	await mendCalls( owner );
	await message( frame ).getByRole( "button" , { name: "Try again" } ).click();
	await expect( frame.locator( "#list-empty" ) ).toBeVisible();
	await expect.poll( () => videos( frame ) ).toBe( 0 );
	// The undo leads to the list, where the video is again.
	await owner.keyboard.press( "ControlOrMeta+z" );
	await expect( frame.locator( ".row-button" ) ).toHaveCount( 1 );
	expect( new URL( owner.url() ).pathname ).toBe( "/slides" );
});
