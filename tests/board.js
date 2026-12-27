// What the tests of the board share. The host that they run against, and most of what they do
// with it, come from the host's own tests, in the folder beside this repo.
import { frameOf } from "../../ProjectLambda/tests/browser/fixtures.js";

export { breakCalls , callsOf , expect , frameOf , mendCalls , refuseCalls , test } from "../../ProjectLambda/tests/browser/fixtures.js";
export { checkOf , LONG , SIZES } from "../../ProjectLambda/tests/browser/fits.js";

// openBoard starts with these cards and no others. The board itself is never
// deleted, because the ID of a deleted doc cannot be used again.
export async function openBoard( page , cards = [] , view = "" ) {
	await page.goto( "/todo" );
	let frame = await frameOf( page );
	const ids = await frame.evaluate( async ( cards ) => {
		for ( const { id } of await host.docs.list( "cards" ) ) await host.docs.delete( "cards" , id );
		const ids = [];
		for ( const card of cards ) {
			const made = await host.docs.create( "cards" , { note: "" , list: "todo" , done: false , order: ( ids.length + 1 ) * 1024 , ...card } );
			ids.push( made.id );
		}
		return ids;
	} , cards );
	await page.goto( "/todo" + view.replace( "ID" , ids[ 0 ] ) );
	frame = await frameOf( page );
	return { frame , ids };
}
