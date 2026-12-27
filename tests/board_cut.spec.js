// Sharing that is cut off.
import { addCard , cardsOf , expect , frameOf , newBoard , openBoard , shareBoard , test , titlesOf } from "./board.js";

const groupsOf = ( frame , ids ) => frame.evaluate( async ( ids ) => {
	const groups = [];
	for ( let at = 0; at < ids.length; at += 25 ) {
		groups.push( ...await Promise.all( ids.slice( at , at + 25 ).map( async ( id ) => ( await host.docs.access( "cards" , id ) ).members.map( ( member ) => member.group ?? null ).join() ) ) );
	}
	return groups;
} , ids );

test.use( { isAlone: "board cut" } );

test( "pressing share again finishes what is left" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [] );
	await frame.evaluate( async () => {
		const docs = Array.from( { length: 450 } , ( _ , at ) => ( { collection: "cards" , create: { title: `Card ${at}` , note: "" , list: [ "todo" , "doing" , "done" ][ at % 3 ] , done: false , order: ( at + 1 ) * 1024 } } ) );
		for ( let at = 0; at < docs.length; at += 100 ) await host.docs.batch( docs.slice( at , at + 100 ).map( ( one ) => ( { verb: "docs.create" , input: { collection: "cards" , data: one.create } } ) ) );
	});
	await owner.reload();
	let board = await frameOf( owner );
	await expect( board.locator( ".face" ) ).toHaveCount( 450 );
	const ids = await board.evaluate( async () => ( await host.docs.list( "cards" ) ).map( ( doc ) => doc.id ) );
	expect( ids ).toHaveLength( 450 );

	// The host stops answering at the third call, which is the second part of the cards.
	await board.evaluate( () => {
		const real = host.docs.putInGroup;
		let calls = 0;
		host.docs.putInGroup = ( ...values ) => ++calls === 3 ? Promise.reject( Object.assign( new Error( "cut" ) , { code: "unreachable" } ) ) : real( ...values );
	});
	await board.locator( "#share-button" ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( board.locator( ".host-message" ) ).toContainText( "Sharing stopped halfway" );
	await expect( board.locator( "#share-button" ) ).toContainText( "Finish sharing" );
	const part = ( await groupsOf( board , ids ) ).filter( Boolean ).length;
	expect( part ).toBe( 200 );
	const main = await board.evaluate( async () => ( await host.docs.get( "boards" , "main" ) ).data );
	expect( main.shared ).toBeUndefined();
	const group = main.group;
	expect( group ).toEqual( expect.any( String ) );

	// A new visit shows the same, and the one press finishes it, with no question and no second group.
	await owner.reload();
	board = await frameOf( owner );
	await expect( board.locator( "#share-button" ) ).toContainText( "Finish sharing" );
	await board.locator( "#share-button" ).click();
	await expect( board.locator( "#share-button" ) ).toBeHidden( { timeout: 30_000 } );
	expect( ( await groupsOf( board , ids ) ).every( ( one ) => one === group ) ).toBe( true );
	const after = await board.evaluate( async () => ( await host.docs.get( "boards" , "main" ) ).data );
	expect( after ).toEqual( { ...main , shared: true } );
	expect( await board.evaluate( async () => ( await host.groups.list?.() )?.length ?? 1 ) ).toBe( 1 );
	await expect( board.locator( "#link-button" ) ).toBeVisible();
});

test( "a group that was made before sharing was cut off is used by the next try" , async ( { owner } ) => {
	let { frame } = await openBoard( owner , [ { title: "One" } ] );
	await newBoard( owner , frame , "Cut" );
	await addCard( frame , "Card" );
	// The group is made, and neither the board nor the page can do anything after that.
	await frame.evaluate( () => {
		const cut = () => Promise.reject( Object.assign( new Error( "cut" ) , { code: "unreachable" } ) );
		const real = host.docs.set;
		host.docs.set = ( ...values ) => values[ 2 ].group ? cut() : real( ...values );
		host.groups.delete = cut;
	});
	await frame.locator( "#share-button" ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( frame.locator( ".host-message" ) ).toContainText( "Sharing stopped halfway" );
	await owner.reload();
	frame = await frameOf( owner );
	await shareBoard( owner , frame );
	expect( await frame.evaluate( async () => ( await host.groups.list() ).filter( ( { name } ) => name === "Cut" ).length ) ).toBe( 1 );
});
