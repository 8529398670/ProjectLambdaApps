// What the tests of a video that people share have in common.
import { answering } from "../../ProjectLambda/tests/browser/share.js";
import { forgetNames , invite , isOpen , join } from "../../ProjectLambda/tests/browser/fixtures.js";
import { appFrameOf , dataOf , expect , exportAs , FOUND , message , openDeck , picks } from "./slides.js";

export { answering };

// meeting runs with the owner and somebody else, who has joined and has a browser of their own.
export async function meeting( { owner , browser , host } , name , work , options = {} ) {
	await forgetNames( owner );
	const link = await invite( owner , host );
	// The same as `another`, but the browser of the other one can have the size of a phone.
	const context = await browser.newContext( options );
	try {
		const page = await context.newPage();
		await join( page , link , name );
		await isOpen( page );
		await owner.evaluate( () => Letting.vouch() );
		await page.goto( `${host.address}/slides` );
		await appFrameOf( page );
		await work( { page , context , other: await page.evaluate( () => Page.current.me.id ) } );
	} finally {
		await context.close();
	}
}

// openFor gives the frame of the page of somebody else, at a video.
export async function openFor( page , host , id ) {
	await page.goto( `${host.address}/slides/video/${id}` );
	return appFrameOf( page );
}

// shareWith gives somebody a video. The first time the shell asks the owner.
export const shareWith = ( owner , frame , id , account , can = "change" , isFirst = true ) => {
	const share = () => frame.evaluate( ( [ id , account , can ] ) => host.docs.share( "videos" , id , [ { account , can } ] ).then( () => "" , ( error ) => error.code ) , [ id , account , can ] );
	return isFirst ? answering( owner , "yes" , share ) : share();
};

// together makes a video of six slides that the owner shares, and gives both frames at it.
export async function together( { owner , page , host , other } , count = 6 , more = {} , can = "change" ) {
	const mine = await openDeck( owner , count , more );
	expect( await shareWith( owner , mine.frame , mine.id , other , can ) ).toBe( "" );
	return { ...mine , mine: mine.frame , theirs: await openFor( page , host , mine.id ) };
}

// used says which slides a frame shows as used.
export const used = ( frame ) => picks( frame ).evaluateAll( ( fields ) => fields.map( ( field ) => field.checked ? "x" : "-" ).join( "" ) );

// leftOut gives the slides that the doc leaves out, as their numbers from 1.
export async function leftOut( frame , id , files ) {
	const { left_out = [] } = await dataOf( frame , id );
	return left_out.map( ( file ) => files.indexOf( file ) + 1 ).sort( ( one , two ) => one - two );
}

// exported has the owner make a file of a kind and waits until it is there.
export async function exported( frame , kind = "pdf" ) {
	await exportAs( frame , kind );
	await expect( message( frame ) ).toContainText( "file is ready." , FOUND );
}

// pagesIn counts the pages of a PDF.
export const pagesIn = ( contents ) => ( contents.toString( "latin1" ).match( /\/Type \/Page /g ) ?? [] ).length;
