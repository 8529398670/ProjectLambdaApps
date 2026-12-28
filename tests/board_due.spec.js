// Cards with a day: what the board shows, and the reminders behind it, with the page closed too.
import { callsOf , cardsOf , comeBack , expect , frameOf , goAway , openBoard , openFor , run , test } from "./board.js";

test.use( { isAlone: "board due" } );

const DAY = "2090-03-01";
const reminders = ( frame ) => frame.evaluate( async () => ( await host.schedules.list( { prefix: "card:" } ) ).items.map( ( { name , at , input } ) => ( { name , at: at.slice( 0 , 16 ) , input } ) ) );
const openCard = ( frame , title ) => frame.getByRole( "button" , { name: title , exact: true } ).click();
const atOf = async ( frame ) => ( await reminders( frame ) ).map( ( { input } ) => input.at );

// What the bell of the person has of an app.
const told = async ( page ) => page.evaluate( async () => ( await Transport.send( "notices.list" , {} ) ).items.filter( ( { app } ) => app ).map( ( { title , text } ) => ( { title , text } ) ) );

// In a minute, on the clock of the person.
const soon = ( frame ) => frame.evaluate( () => {
	const zone = host.me.time_zone || undefined;
	const at = new Date( Date.now() + 65_000 );
	return { day: at.toLocaleDateString( "sv-SE" , { timeZone: zone } ) , time: at.toLocaleTimeString( "sv-SE" , { timeZone: zone } ).slice( 0 , 5 ) };
});

test( "a day makes a reminder, which follows the card" , async ( { owner } ) => {
	const { frame , ids } = await openBoard( owner , [ { title: "Milk" } ] );
	await openCard( frame , "Milk" );
	await expect( frame.locator( "#panel-time" ) ).toBeDisabled();
	await frame.getByLabel( "Day" , { exact: true } ).fill( DAY );
	await expect( frame.locator( ".face-due" ) ).toContainText( "2090" );
	await expect.poll( () => reminders( frame ) ).toMatchObject( [ { name: `card:${ids[ 0 ]}` , input: { card: ids[ 0 ] , at: `${DAY}T09:00` , says: "A card is due" } } ] );
	expect( ( await reminders( frame ) )[ 0 ].input.name ).toBeUndefined();
	await frame.getByLabel( "Time" , { exact: true } ).fill( "14:30" );
	await expect.poll( () => atOf( frame ) ).toEqual( [ `${DAY}T14:30` ] );

	// Both changes of the card came one after the other, so they are one step. The reminder follows
	// without a step of its own.
	await owner.locator( "#bar-undo" ).click();
	await expect.poll( () => reminders( frame ) ).toEqual( [] );
	await expect( frame.getByLabel( "Time" , { exact: true } ) ).toHaveValue( "" );
	await owner.locator( "#bar-redo" ).click();
	await expect.poll( () => atOf( frame ) ).toEqual( [ `${DAY}T14:30` ] );

	// The name leaves only once the person says so.
	await frame.getByLabel( "Reminders say what the card is called" ).check();
	await expect.poll( async () => ( await reminders( frame ) )[ 0 ].input.name ).toBe( "Milk" );
	await frame.getByLabel( "Title" , { exact: true } ).fill( "Oat milk" );
	await frame.getByLabel( "Title" , { exact: true } ).press( "Enter" );
	// That closes the card.
	await openCard( frame , "Oat milk" );
	await expect.poll( async () => ( await reminders( frame ) )[ 0 ].input.name ).toBe( "Oat milk" );
	await frame.getByLabel( "Reminders say what the card is called" ).uncheck();
	await expect.poll( async () => ( await reminders( frame ) )[ 0 ].input.name ).toBeUndefined();

	await frame.locator( "#panel-done" ).check();
	await expect.poll( () => reminders( frame ) ).toEqual( [] );
	await frame.locator( "#panel-done" ).uncheck();
	await expect.poll( () => atOf( frame ) ).toEqual( [ `${DAY}T14:30` ] );
	await frame.getByRole( "button" , { name: "No day" } ).click();
	await expect.poll( () => reminders( frame ) ).toEqual( [] );
	await expect( frame.locator( ".face-due" ) ).toBeHidden();
});

test( "a day that is over makes none, and a board of today opens as before" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Late" , due: "2020-03-01" } , { title: "Odd" , due: "soon" , due_time: 7 } , { title: "Old" } ] );
	await expect( frame.locator( ".face-due.is-late" ) ).toHaveCount( 1 );
	await expect( frame.locator( ".face-due:visible" ) ).toHaveCount( 1 );
	const calls = await callsOf( owner );
	await openCard( frame , "Old" );
	await owner.waitForTimeout( 1500 );
	expect( await reminders( frame ) ).toEqual( [] );
	expect( calls.filter( ( { verb } ) => verb === "schedules.save" ) ).toEqual( [] );
});

test( "a day that was set offline, and one that another device changed" , async ( { owner , host } ) => {
	const { frame } = await openBoard( owner , [ { title: "Tea" } ] );
	await goAway( owner );
	await openCard( frame , "Tea" );
	await frame.getByLabel( "Day" , { exact: true } ).fill( DAY );
	await comeBack( owner );
	await expect.poll( () => atOf( frame ) , { timeout: 20_000 } ).toEqual( [ `${DAY}T09:00` ] );
	const second = await owner.context().newPage();
	const other = await openFor( second , host );
	await openCard( other , "Tea" );
	await other.getByLabel( "Day" , { exact: true } ).fill( "2090-04-02" );
	await expect.poll( () => atOf( frame ) ).toEqual( [ "2090-04-02T09:00" ] );
	// Claude, or a script, changes only the card. The next look puts the reminder right.
	await run( other , () => host.docs.list( "cards" ).then( ( [ { id } ] ) => host.docs.set( "cards" , id , { due_time: "08:15" } ) ).then( () => "" ) );
	await expect.poll( () => atOf( frame ) ).toEqual( [ "2090-04-02T08:15" ] );
	await run( other , () => host.docs.list( "cards" ).then( ( [ { id } ] ) => host.docs.delete( "cards" , id ) ).then( () => "" ) );
	await expect.poll( () => reminders( frame ) ).toEqual( [] );
	await second.close();
});

test( "it comes with every page closed, once, and not for a card that was deleted meanwhile" , async ( { owner , host } ) => {
	test.setTimeout( 180_000 );
	const { frame , ids } = await openBoard( owner , [ { title: "Comes" } , { title: "Is gone" } ] );
	const { day , time } = await soon( frame );
	for ( const title of [ "Comes" , "Is gone" ] ) {
		await openCard( frame , title );
		await frame.getByLabel( "Day" , { exact: true } ).fill( day );
		await frame.getByLabel( "Time" , { exact: true } ).fill( time );
		await owner.keyboard.press( "Escape" );
	}
	await expect.poll( async () => ( await reminders( frame ) ).length ).toBe( 2 );
	// Away from the board, so that nothing there takes the reminder of the deleted one away.
	await owner.goto( `${host.address}/_host/keys` );
	await owner.evaluate( () => navigator.serviceWorker?.ready );
	const other = await owner.context().newPage();
	await other.goto( `${host.address}/todo` );
	const there = await frameOf( other );
	await there.evaluate( async ( id ) => {
		host.schedules.delete = async () => {};
		await host.docs.delete( "cards" , id );
	} , ids[ 1 ] );
	await other.close();
	await expect.poll( () => told( owner ) , { timeout: 120_000 , intervals: [ 2000 ] } ).toEqual( [ { title: "Todo: A card is due" , text: "" } ] );
	await owner.waitForTimeout( 3000 );
	expect( await told( owner ) ).toHaveLength( 1 );
	// It leads to the card.
	await owner.goto( `${host.address}/_host/notices` );
	await owner.getByText( "Todo: A card is due" ).first().click();
	await expect( owner ).toHaveURL( `${host.address}/todo/card/${ids[ 0 ]}` );
	const again = await frameOf( owner );
	await expect( again.getByLabel( "Title" , { exact: true } ) ).toHaveValue( "Comes" );
	expect( Object.keys( await cardsOf( again ) ) ).toEqual( [ "Comes" ] );
	expect( await reminders( again ) ).toEqual( [] );
});
