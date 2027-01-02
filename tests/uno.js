// What the tests of Uno share.
import { expect , forgetNames , frameOf , invite , isOpen , join } from "../../ProjectLambda/tests/browser/fixtures.js";
import { run } from "../../ProjectLambda/tests/browser/share.js";

export { callsOf , expect , frameOf , test , undoing } from "../../ProjectLambda/tests/browser/fixtures.js";
export { checkOf , LONG , SIZES } from "../../ProjectLambda/tests/browser/fits.js";
export { comeBack , goAway } from "../../ProjectLambda/tests/browser/waiting.js";
export { run };

// ready makes the two collections into those that only the lambda writes, as the README says.
export const ready = ( owner ) => owner.evaluate( async () => {
	const { items } = await Transport.send( "collections.all" );
	for ( const name of [ "tables" , "hands" ] ) {
		const { id , text , instance } = items.find( ( one ) => one.name === name );
		const wanted = `name: ${name}\nnew_docs: {encryption: host-readable, seen_by: nobody}\nwritten_by: [apps/lambdas/uno]\n`;
		if ( text !== wanted ) await Transport.send( "collections.save" , { id , instance: instance.id , base: text , text: wanted } );
	}
});

export async function openUno( page , host , view = "" ) {
	await page.goto( `${host.address}/uno${view}` );
	return frameOf( page );
}

// withPeople runs with the owner and others who have never been at the host, each in a browser of
// their own. Each of `all` has page, context, frame and id, and the owner is the first.
export async function withPeople( { owner , browser , host } , names , work , options = {} ) {
	await forgetNames( owner );
	const contexts = [];
	try {
		const all = [ { page: owner , context: owner.context() } ];
		for ( const name of names ) {
			const link = await invite( owner , host );
			const context = await browser.newContext( options );
			contexts.push( context );
			const page = await context.newPage();
			await join( page , link , name );
			await isOpen( page );
			await owner.evaluate( () => Letting.vouch() );
			all.push( { page , context } );
		}
		await ready( owner );
		for ( const one of all ) {
			one.frame = await openUno( one.page , host );
			one.id = await one.frame.evaluate( () => host.me.id );
		}
		await work( all );
	} finally {
		for ( const context of contexts ) await context.close();
	}
}

export const call = ( frame , input ) => run( frame , ( input ) => host.call( "lambdas/uno" , input ) , input );

// begin deals, and gives the ID of the table.
export async function begin( frame , players , target = 0 ) {
	const made = await call( frame , { action: "new" , players , target } );
	expect( made ).toMatchObject( { table: expect.any( String ) } );
	return made.table;
}

// see gives a table as somebody sees it, with their seat and hand.
export const see = ( frame , table ) => run( frame , async ( id ) => {
	const { data } = await host.docs.get( "tables" , id );
	const seat = data.players.findIndex( ( { account } ) => account === host.me.id );
	return { ...data , seat , hand: ( await host.docs.get( "hands" , `${id}.${seat}` ) ).data };
} , table );

const isWild = ( card ) => card === "W" || card === "F";
export const fits = ( card , { top , color } , hand ) => card === "F" ? !hand.some( ( one ) => one[ 0 ] === color && !isWild( one ) ) : card === "W" || card[ 0 ] === color || !isWild( top ) && card[ 1 ] === top[ 1 ];

// moveOf gives a move that the rules allow for whoever sees this.
export function moveOf( { phase , now , hand , version } ) {
	if ( phase === "drawn" ) return { action: "keep" , version };
	const card = hand.cards.find( ( one ) => fits( one , now , hand.cards ) );
	if ( !card ) return { action: "draw" , version };
	return { action: "play" , card , version , ...isWild( card ) ? { color: "B" } : {} };
}

// dealt begins games until one of them is as wanted, which takes a few.
export async function dealt( frame , players , isWanted ) {
	for ( let tried = 0; tried < 80; tried++ ) {
		const table = await begin( frame , players );
		const seen = await see( frame , table );
		if ( isWanted( seen ) ) return { table , seen };
		await call( frame , { action: "leave" , table } );
	}
	throw new Error( "no game was as wanted" );
}

// finish plays a round to its end with calls, each by the person whose turn it is.
export async function finish( all , table ) {
	for ( let moves = 0; moves < 600; moves++ ) {
		const seen = await see( all[ 0 ].frame , table );
		if ( ![ "play" , "drawn" ].includes( seen.phase ) ) return seen;
		const whose = all.find( ( { id } ) => id === seen.players[ seen.now.turn ].account );
		const done = await call( whose.frame , { table , ...moveOf( await see( whose.frame , table ) ) } );
		// A move from the screen can still have been on its way.
		if ( ![ "moved_on" , "not_your_turn" ].includes( done ) ) expect( done ).toMatchObject( { table } );
	}
	throw new Error( "the round did not end" );
}
