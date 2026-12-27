// Sharing a board that was made by the version before boards.
import { addCard , cardsOf , expect , frameOf , openBoard , shareBoard , test , titlesOf } from "./board.js";

const groupsOf = ( frame , ids ) => frame.evaluate( async ( ids ) => {
	const groups = [];
	for ( let at = 0; at < ids.length; at += 25 ) {
		groups.push( ...await Promise.all( ids.slice( at , at + 25 ).map( async ( id ) => ( await host.docs.access( "cards" , id ) ).members.map( ( member ) => member.group ?? null ).join() ) ) );
	}
	return groups;
} , ids );

test.use( { isAlone: "board legacy" } );

test( "it opens card by card, and can then be shared, with the cards that were there" , async ( { owner } ) => {
	const { frame , ids } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" , note: "Brown" } , { title: "Eggs" , list: "doing" , order: 3072 } , { title: "Tea" , list: "done" , done: true } ] );
	const first = await frame.evaluate( async () => ( await host.docs.get( "boards" , "main" ) ).data );
	// The board of that version has lists only, and no card has a board.
	expect( Object.keys( first ) ).toEqual( [ "lists" ] );
	expect( Object.values( await cardsOf( frame ) ).some( ( card ) => "board" in card ) ).toBe( false );
	await expect( frame.locator( "#board-name" ) ).toHaveText( "Todo" );
	for ( const [ id , title ] of [ [ ids[ 0 ] , "Milk" ] , [ ids[ 1 ] , "Bread" ] , [ ids[ 2 ] , "Eggs" ] , [ ids[ 3 ] , "Tea" ] ] ) {
		await owner.goto( `/todo/card/${id}` );
		const opened = await frameOf( owner );
		await expect( opened.getByLabel( "Title" ) ).toHaveValue( title );
		await expect( opened.locator( "#board-name" ) ).toHaveText( "Todo" );
	}
	await owner.goto( "/todo" );
	const board = await frameOf( owner );
	await expect( titlesOf( board ) ).toHaveText( [ "Milk" , "Bread" ] );
	await expect( titlesOf( board , "doing" ) ).toHaveText( [ "Eggs" ] );
	await expect( titlesOf( board , "done" ) ).toHaveText( [ "Tea" ] );
	// A card that is made now on that board has no board either, as the cards before it.
	await addCard( board , "Jam" );
	await expect( titlesOf( board ) ).toHaveText( [ "Milk" , "Bread" , "Jam" ] );
	await expect.poll( async () => ( await cardsOf( board ) ).Jam ).toEqual( { title: "Jam" , note: "" , list: "todo" , done: false , order: 3072 } );

	await shareBoard( owner , board );
	const all = await board.evaluate( async () => ( await host.docs.list( "cards" ) ).map( ( doc ) => doc.id ) );
	expect( all ).toHaveLength( 5 );
	const group = await board.evaluate( async () => ( await host.docs.get( "boards" , "main" ) ).data.group );
	expect( await groupsOf( board , all ) ).toEqual( Array( 5 ).fill( group ) );
	// What was there is not changed by it.
	expect( Object.values( await cardsOf( board ) ).some( ( card ) => "board" in card ) ).toBe( false );
	await expect( titlesOf( board ) ).toHaveText( [ "Milk" , "Bread" , "Jam" ] );
	// A card made after it is in the group at once.
	await addCard( board , "Honey" );
	await expect( titlesOf( board ) ).toHaveText( [ "Milk" , "Bread" , "Jam" , "Honey" ] );
	const findHoney = () => board.evaluate( async () => ( await host.docs.list( "cards" ) ).find( ( doc ) => doc.data.title === "Honey" )?.id ?? null );
	await expect.poll( findHoney ).not.toBeNull();
	const honey = await findHoney();
	await expect.poll( () => groupsOf( board , [ honey ] ) ).toEqual( [ group ] );
});
