import { mkdirSync , writeFileSync } from "node:fs";
import path from "node:path";
import { addVideo , appFrameOf , breakCalls , expect , expectSlides , FOUND , lecture , mendCalls , openSlides , stopInTheMiddle , test } from "./slides.js";

const cards = ( frame ) => frame.locator( ".slide-card" );

test( "a video becomes its slides" , async ( { owner } ) => {
	const { file , starts } = lecture();
	let frame = await openSlides( owner );
	await expect( frame.locator( "#list-empty" ) ).toBeVisible();
	await addVideo( frame , file );
	await expect( frame.locator( "#video-title" ) ).toHaveText( "A lecture" );
	await expectSlides( frame );
	await expect( frame.locator( "#video-state-text" ) ).toHaveText( `Slides: ${starts.length}` );

	await cards( frame ).nth( 1 ).click();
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
	await owner.getByRole( "button" , { name: "Delete" , exact: true } ).click();
	await expect( frame.locator( "#list-empty" ) ).toBeVisible();
} );

test( "the page is closed while the job runs" , async ( { owner } ) => {
	const { file , starts } = lecture();
	const frame = await openSlides( owner );
	await addVideo( frame , file );
	await expect.poll( () => frame.evaluate( async () => ( await host.jobs( { limit: 1 } ) ).items[ 0 ]?.state ) , FOUND ).toMatch( /waiting|running|finished/ );
	await owner.goto( "/" );
	await owner.goto( "/slides" );
	const again = await appFrameOf( owner );
	await expect( again.locator( ".row-state" ) ).toHaveText( `Slides: ${starts.length}` , FOUND );
} );

test( "a file that is not a video" , async ( { owner } , info ) => {
	const frame = await openSlides( owner );
	const [ text , fake ] = [ "notes.txt" , "fake.mp4" ].map( ( name ) => path.join( info.outputDir , name ) );
	mkdirSync( info.outputDir , { recursive: true } );
	for ( const file of [ text , fake ] ) writeFileSync( file , "Only a text." );
	await frame.locator( "#choose" ).setInputFiles( text );
	await expect( frame.locator( "#message-text" ) ).toHaveText( "That is not a video." );
	await addVideo( frame , fake );
	await expect( frame.locator( "#video-failed" ) ).toHaveText( "This file is not a video that can be read." , FOUND );
	// It says so after a reload too.
	await owner.reload();
	await expect( ( await appFrameOf( owner ) ).locator( "#video-failed" ) ).toHaveText( "This file is not a video that can be read." , FOUND );
} );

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
} );

test( "the host stops in the middle" , async ( { owner , host } ) => {
	const frame = await stopInTheMiddle( owner , host );
	// Nobody else has the key of the video, so it has to be started again.
	await expect( frame.locator( "#video-failed" ) ).toBeVisible( FOUND );
	await frame.locator( "#video-find" ).click();
	await expectSlides( frame );
} );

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

test( "a video that was not deleted says so, can be closed, and can be tried again" , async ( { owner } ) => {
	const frame = await openVideo( owner );
	await breakCalls( owner , "^docs\\.(delete|batch)$" );
	await frame.locator( "#video-delete" ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( frame.locator( "#message-text" ) ).toHaveText( "The video was not deleted." );
	await frame.getByRole( "button" , { name: "Close message" } ).click();
	await expect( frame.locator( "#message" ) ).toBeHidden();

	await frame.locator( "#video-delete" ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( frame.locator( "#message-again" ) ).toBeVisible();
	await mendCalls( owner );
	await frame.locator( "#message-again" ).click();
	await expect( frame.locator( "#list-empty" ) ).toBeVisible();
	expect( await videos( frame ) ).toBe( 0 );
} );

test( "an answer that comes after the video was left deletes nothing" , async ( { owner } ) => {
	const frame = await openVideo( owner );
	await frame.locator( "#video-delete" ).click();
	await owner.locator( "#ask" ).waitFor();
	await owner.goBack();
	await expect( frame.locator( "#list" ) ).toBeVisible();
	// The shell may have answered no by itself already.
	if ( await owner.locator( "#ask-yes" ).isVisible() ) await owner.locator( "#ask-yes" ).click();
	await expect( owner.locator( "#ask" ) ).toBeHidden();
	await expect( frame.locator( ".row-button" ) ).toHaveCount( 1 );
	expect( await videos( frame ) ).toBe( 1 );
	expect( new URL( owner.url() ).pathname ).toBe( "/slides" );
} );
