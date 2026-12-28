// What the tests of the slides share.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { appFrameOf , expect } from "../../ProjectLambda/tests/browser/fixtures.js";

export { appFrameOf , breakCalls , expect , mendCalls , refuseCalls , test } from "../../ProjectLambda/tests/browser/fixtures.js";
export { barriersIn , checkOf , LONG , SIZES } from "../../ProjectLambda/tests/browser/fits.js";

const made = new Map();

// lecture makes a video with 5 slides, and gives its path and when each slide comes.
export function lecture( minutes = 10 ) {
	if ( made.has( minutes ) ) return made.get( minutes );
	const tests = import.meta.dirname;
	const python = execFileSync( "python3" , [ "-c" , "import lambdas; print( lambdas.program( 'find-slides' )[ 0 ] )" ] , { cwd: tests , encoding: "utf8" } ).trim();
	const file = path.join( mkdtempSync( path.join( tmpdir() , "lecture-" ) ) , "A lecture.mp4" );
	const said = execFileSync( python , [ path.join( tests , "lecture.py" ) , file , String( minutes * 60 ) , "5" ] , { encoding: "utf8" } );
	made.set( minutes , { file , starts: JSON.parse( said ) } );
	return made.get( minutes );
}

// openSlides starts with no videos, and gives the frame of the page.
export async function openSlides( page ) {
	await page.goto( "/slides" );
	const frame = await appFrameOf( page );
	await frame.evaluate( async () => { for ( const { id } of await host.docs.list( "videos" ) ) await host.docs.delete( "videos" , id ); } );
	await page.goto( "/slides" );
	return appFrameOf( page );
}

// openDeck opens a video whose slides are there already, with a picture for each. `more` has other
// fields of its doc. It gives the frame and the IDs of the doc and of the pictures.
export async function openDeck( page , count = 6 , more = {} ) {
	const frame = await openSlides( page );
	const { id , files } = await frame.evaluate( async ( { count , more } ) => {
		const { id } = await host.docs.create( "videos" , { title: "A lecture" , added_at: "2026-12-20T10:00:00Z" } );
		const slides = [];
		for ( let at = 0; at < count; at++ ) {
			const canvas = Object.assign( document.createElement( "canvas" ) , { width: 640 , height: 360 } );
			const draw = canvas.getContext( "2d" );
			// The left half and the right half have colors of their own.
			for ( const [ x , color ] of [ [ 0 , "#c02020" ] , [ 320 , "#2020c0" ] ] ) {
				draw.fillStyle = color;
				draw.fillRect( x , 0 , 320 , 360 );
			}
			draw.fillStyle = "#ffffff";
			draw.font = "80px sans-serif";
			draw.fillText( String( at + 1 ) , 100 , 200 );
			const blob = await new Promise( ( resolve ) => { canvas.toBlob( resolve , "image/jpeg" ); } );
			const file = await host.files.put( "videos" , id , blob , { name: `${at + 1}.jpg` , copies: {} } );
			slides.push( { at: at * 60 , file: file.id , width: 640 , height: 360 } );
		}
		await host.docs.set( "videos" , id , { file: slides[ 0 ].file , slides , ...more } );
		return { id , files: slides.map( ( { file } ) => file ) };
	} , { count , more } );
	await page.goto( `/slides/video/${id}` );
	const again = await appFrameOf( page );
	await expect( again.locator( ".slide-card" ) ).toHaveCount( count );
	return { frame: again , id , files };
}

// dataOf gives what the doc of a video holds now.
export const dataOf = ( frame , id ) => frame.evaluate( async ( id ) => ( await host.docs.get( "videos" , id ) ).data , id );

// addVideo chooses a file for a new video, and opens that video.
export async function addVideo( frame , file ) {
	await frame.locator( "#choose" ).setInputFiles( file );
	await frame.locator( ".row-button" , { hasText: path.parse( file ).name } ).click();
	await expect( frame.locator( "#video" ) ).toBeVisible();
}

// How long the slides of the lecture can take.
export const FOUND = { timeout: 45_000 };

// expectSlides looks whether each slide of the lecture is there once, with its time.
export async function expectSlides( frame , { starts } = lecture() ) {
	const cards = frame.locator( ".slide-card" );
	await expect( cards ).toHaveCount( starts.length , FOUND );
	for ( const [ at , time ] of ( await cards.locator( ".slide-time" ).allTextContents() ).entries() ) {
		const [ minutes , seconds ] = time.split( ":" ).map( Number );
		expect( Math.abs( minutes * 60 + seconds - starts[ at ] ) ).toBeLessThan( 2 );
	}
	await expect.poll( () => cards.first().locator( "img" ).evaluate( ( picture ) => picture.naturalWidth ) ).toBe( 512 );
}

// A search in ten minutes of video can be over before anyone sees it.
export const LONGER = 30;

// stopInTheMiddle ends the host as a power cut does, while a lecture is looked through, and starts
// it again.
export async function stopInTheMiddle( page , host ) {
	const { file } = lecture( LONGER );
	const frame = await openSlides( page );
	await addVideo( frame , file );
	// That is not there for long, so it is looked for in every frame.
	await frame.waitForFunction( () => document.getElementById( "video-state-text" ).textContent === "Looking for slides" , null , { ...FOUND , polling: "raf" } );
	await host.kill();
	await host.relaunch();
	return frame;
}

export const message = ( frame ) => frame.locator( ".host-message" );
export const picks = ( frame ) => frame.locator( ".slide-card input" );

// exportAs starts an export with the dialog.
export async function exportAs( frame , kind , size = "picture" ) {
	await frame.locator( "#video-export" ).click();
	await frame.locator( "#export-kind" ).selectOption( kind );
	await frame.locator( "#export-size" ).selectOption( size );
	await frame.locator( "#export" ).getByRole( "button" , { name: "Export" , exact: true } ).click();
}

// saved presses a button and gives the name and the contents of the file that comes.
export async function saved( page , button ) {
	// The shell gives one file for each press, and cannot tell two of them apart while the browser
	// still counts the first.
	await page.waitForFunction( () => !navigator.userActivation.isActive && !Press.isActive );
	const waiting = page.waitForEvent( "download" , { timeout: 20_000 } );
	await button.click();
	const download = await waiting;
	return { name: download.suggestedFilename() , contents: await readFile( await download.path() ) };
}

// pagesOf reads how many pages a PDF has and how large they are.
function pagesOf( contents ) {
	const text = contents.toString( "latin1" );
	return { count: text.match( /\/Type \/Page /g ).length , boxes: [ ...new Set( text.match( /\/MediaBox \[[^\]]*\]/g ) ) ] };
}

// exportBoth makes a file of each kind from 40 slides, with 3 left out and a crop, and then a newer
// one. Docs that the host can read and those that it cannot have to do the same.
export async function exportBoth( owner ) {
	const { frame , id , files } = await openDeck( owner , 40 , { crop: { left: 0 , top: 0 , width: 0.5 , height: 1 } } );
	await picks( frame ).nth( 3 ).click();
	await picks( frame ).nth( 5 ).click( { modifiers: [ "Shift" ] } );
	await exportAs( frame , "pdf" );
	await expect( message( frame ) ).toContainText( "The PDF file is ready." , FOUND );
	const pdf = await saved( owner , message( frame ).getByRole( "button" , { name: "Save" } ) );
	expect( pdf.name ).toBe( "A lecture.pdf" );
	expect( pagesOf( pdf.contents ) ).toEqual( { count: 37 , boxes: [ "/MediaBox [0 0 960.00 1080.00]" ] } );
	const first = ( await dataOf( frame , id ) ).exports.pdf;
	expect( first.pages ).toBe( 37 );

	await exportAs( frame , "pptx" , "16:9" );
	await expect( message( frame ) ).toContainText( "The PowerPoint file is ready." , FOUND );
	await expect( frame.locator( "#video-files li" ) ).toHaveCount( 2 );
	const pptx = await saved( owner , frame.locator( "#video-files .file-save" ).last() );
	expect( pptx.name ).toBe( "A lecture.pptx" );
	expect( pptx.contents.subarray( 0 , 2 ).toString() ).toBe( "PK" );

	// A newer one takes the place of the last.
	await exportAs( frame , "pdf" , "a4" );
	await expect( message( frame ) ).toContainText( "The PDF file is ready." , FOUND );
	const { exports , left_out } = await dataOf( frame , id );
	expect( left_out ).toEqual( files.slice( 3 , 6 ) );
	const there = await frame.evaluate( async ( id ) => ( await host.files.list( "videos" , id ) ).filter( ( { type } ) => type !== "image/jpeg" ).map( ( file ) => file.id ) , id );
	expect( there.sort() ).toEqual( [ exports.pdf.file , exports.pptx.file ].sort() );
	expect( exports.pdf.file ).not.toBe( first.file );
}
