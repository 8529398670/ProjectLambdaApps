// What the tests of the slides share.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { appFrameOf , expect } from "../../ProjectLambda/tests/browser/fixtures.js";

export { appFrameOf , breakCalls , expect , mendCalls , test } from "../../ProjectLambda/tests/browser/fixtures.js";
export { checkOf , LONG , SIZES } from "../../ProjectLambda/tests/browser/fits.js";

let made = null;

// lecture makes a video of ten minutes with 5 slides, and gives its path and when each slide comes.
export function lecture() {
	if ( made ) return made;
	const tests = import.meta.dirname;
	const python = execFileSync( "python3" , [ "-c" , "import lambdas; print( lambdas.program( 'find-slides' )[ 0 ] )" ] , { cwd: tests , encoding: "utf8" } ).trim();
	const file = path.join( mkdtempSync( path.join( tmpdir() , "lecture-" ) ) , "A lecture.mp4" );
	const said = execFileSync( python , [ path.join( tests , "lecture.py" ) , file , "600" , "5" ] , { encoding: "utf8" } );
	made = { file , starts: JSON.parse( said ) };
	return made;
}

// openSlides starts with no videos, and gives the frame of the page.
export async function openSlides( page ) {
	await page.goto( "/slides" );
	const frame = await appFrameOf( page );
	await frame.evaluate( async () => { for ( const { id } of await host.docs.list( "videos" ) ) await host.docs.delete( "videos" , id ); } );
	await page.goto( "/slides" );
	return appFrameOf( page );
}

// addVideo chooses a file for a new video, and opens that video.
export async function addVideo( frame , file ) {
	await frame.locator( "#choose" ).setInputFiles( file );
	await frame.locator( ".row-button" , { hasText: path.parse( file ).name } ).click();
	await expect( frame.locator( "#video" ) ).toBeVisible();
}

// How long the slides of the lecture can take.
export const FOUND = { timeout: 45_000 };

// expectSlides looks whether each slide of the lecture is there once, with its time.
export async function expectSlides( frame ) {
	const { starts } = lecture();
	const cards = frame.locator( ".slide-card" );
	await expect( cards ).toHaveCount( starts.length , FOUND );
	for ( const [ at , time ] of ( await cards.locator( "span" ).allTextContents() ).entries() ) {
		const [ minutes , seconds ] = time.split( ":" ).map( Number );
		expect( Math.abs( minutes * 60 + seconds - starts[ at ] ) ).toBeLessThan( 2 );
	}
	await expect.poll( () => cards.first().locator( "img" ).evaluate( ( picture ) => picture.naturalWidth ) ).toBe( 512 );
}

// stopInTheMiddle ends the host as a power cut does, while a lecture is looked through, and starts
// it again.
export async function stopInTheMiddle( page , host ) {
	const frame = await openSlides( page );
	await addVideo( frame , lecture().file );
	// That can be there for less than a second, so it is looked for in every frame.
	await frame.waitForFunction( () => document.getElementById( "video-state-text" ).textContent === "Looking for slides" , null , { ...FOUND , polling: "raf" } );
	await host.kill();
	await host.relaunch();
	return frame;
}
