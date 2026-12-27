// What is typed on the board is not lost: when two people type in one text, when the page is left,
// when somebody else deletes what it was typed in, and when a card comes to a board late.
import { signIn } from "../../ProjectLambda/tests/browser/fixtures.js";
import { addCard , cardsOf , comeBack , expect , frameOf , goAway , groupOf , idOfBoard , isSent , newBoard , openBoard , openFor , run , shareBoard , switchTo , test , titlesOf , trip } from "./board.js";

test.use( { isAlone: "board typing" } );

const show = ( frame , title ) => frame.getByRole( "button" , { name: title , exact: true } ).click();
const idOf = ( frame , title ) => frame.evaluate( async ( title ) => ( await host.docs.list( "cards" ) ).find( ( doc ) => doc.data.title === title )?.id , title );
const remove = ( frame , id ) => run( frame , ( id ) => host.docs.delete( "cards" , id ).then( () => "" ) , id );

test( "two people type in one card at the same time" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "Plan" ] } , async ( { mine , theirs , page } ) => {
		await show( mine , "Plan" );
		await show( theirs , "Plan" );
		const notes = [ mine , theirs ].map( ( frame ) => frame.getByLabel( "Note" , { exact: true } ) );
		await notes[ 0 ].fill( "start" );
		await expect( notes[ 1 ] ).toHaveValue( "start" );
		// The keys for the start and the end do not do the same in every browser.
		await notes[ 0 ].evaluate( ( note ) => { note.focus(); note.setSelectionRange( 0 , 0 ); } );
		await notes[ 1 ].evaluate( ( note ) => { note.focus(); note.setSelectionRange( note.value.length , note.value.length ); } );
		await Promise.all( [
			owner.keyboard.type( "one two three four five six " , { delay: 60 } ),
			page.keyboard.type( " seven eight nine ten eleven" , { delay: 60 } ),
		]);
		const all = "one two three four five six start seven eight nine ten eleven";
		for ( const note of notes ) await expect( note ).toHaveValue( all );
		await expect.poll( async () => ( await cardsOf( mine ) ).Plan.note ).toBe( all );
	});
});

test( "a note that two people change while one of them is away is a question with both texts" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "Plan" ] } , async ( { mine , theirs , page } ) => {
		await show( mine , "Plan" );
		await show( theirs , "Plan" );
		const notes = [ mine , theirs ].map( ( frame ) => frame.getByLabel( "Note" , { exact: true } ) );
		await notes[ 0 ].fill( "bread and milk" );
		await expect( notes[ 1 ] ).toHaveValue( "bread and milk" );
		await goAway( page );
		await notes[ 1 ].fill( "bread and milk and eggs" );
		await notes[ 0 ].fill( "butter and bread and milk" );
		await expect.poll( async () => ( await cardsOf( mine ) ).Plan.note ).toBe( "butter and bread and milk" );
		await comeBack( page );
		await isSent( page );
		// Neither text is lost. Whoever was away sees both and says which one it is.
		expect( ( await cardsOf( mine ) ).Plan.note ).toBe( "butter and bread and milk" );
		await page.locator( "#waiting-line" ).click();
		const asked = page.locator( "#waiting-list" );
		await expect( asked ).toContainText( "bread and milk and eggs" );
		await expect( asked ).toContainText( "butter and bread and milk" );
		await asked.getByRole( "button" , { name: "Use mine" } ).click();
		await expect.poll( async () => ( await cardsOf( mine ) ).Plan.note , { timeout: 20_000 } ).toBe( "bread and milk and eggs" );
	});
});

test( "a title and a note that were just typed are there after the page was left" , async ( { owner } ) => {
	let { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await show( frame , "Milk" );
	// It is saved again so soon that asking now and then can miss it.
	await owner.evaluate( () => {
		let now = Frame.hasUnsaved;
		Object.defineProperty( Frame , "hasUnsaved" , { configurable: true , get: () => now , set: ( value ) => { now = value; window.wasUnsaved ||= value; } } );
	});
	await frame.getByLabel( "Title" ).fill( "Milk and eggs" );
	await frame.getByLabel( "Note" , { exact: true } ).fill( "Two" );
	await expect.poll( () => owner.evaluate( () => window.wasUnsaved ) ).toBe( true );
	await owner.locator( "#bar-home" ).click();
	await expect( owner.locator( "#frame-place iframe" ) ).toHaveCount( 0 );
	await owner.goto( "/todo" );
	frame = await frameOf( owner );
	await expect( titlesOf( frame ) ).toHaveText( [ "Milk and eggs" ] );
	expect( ( await cardsOf( frame ) )[ "Milk and eggs" ].note ).toBe( "Two" );
	// A title is saved without leaving its field, with the space that is typed next still there.
	await show( frame , "Milk and eggs" );
	await frame.getByLabel( "Title" ).fill( "Milk or " );
	await expect.poll( async () => Object.keys( await cardsOf( frame ) ) ).toEqual( [ "Milk or" ] );
	await expect( frame.getByLabel( "Title" ) ).toHaveValue( "Milk or " );
	await expect.poll( () => owner.evaluate( () => Frame.hasUnsaved ) ).toBe( false );
	// An empty one is not saved.
	await frame.getByLabel( "Title" ).fill( "" );
	await owner.waitForTimeout( 800 );
	expect( Object.keys( await cardsOf( frame ) ) ).toEqual( [ "Milk or" ] );
	await owner.keyboard.press( "Escape" );
	await expect( titlesOf( frame ) ).toHaveText( [ "Milk or" ] );
});

test( "what is typed in a card that somebody deletes can be copied" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "One" , "Two" , "Three" ] } , async ( { mine , theirs } ) => {
		const ids = [ await idOf( mine , "One" ) , await idOf( mine , "Two" ) ];
		await show( theirs , "One" );
		await theirs.getByLabel( "Note" , { exact: true } ).fill( "Long thoughts" );
		expect( await remove( mine , ids[ 0 ] ) ).toBe( "" );
		await expect( theirs.locator( "#panel-missing" ) ).toBeVisible();
		// It arrived before that, or it is shown here.
		const isShown = await theirs.locator( "#panel-typed" ).isVisible();
		if ( isShown ) await expect( theirs.locator( "#panel-typed-text" ) ).toHaveValue( "Long thoughts" );
		await theirs.locator( "#panel-missing [data-close]" ).click();
		// The focus is on another card after the one that has it is deleted.
		await theirs.getByRole( "button" , { name: "Two" , exact: true } ).focus();
		expect( await remove( mine , ids[ 1 ] ) ).toBe( "" );
		await expect( theirs.getByRole( "button" , { name: "Three" , exact: true } ) ).toBeFocused();
	});
});

test( "a text for a card that is gone before it is sent is shown" , async ( { owner } ) => {
	const { frame , ids } = await openBoard( owner , [ { title: "Milk" } ] );
	await show( frame , "Milk" );
	// The page hears of nothing until it writes.
	await frame.evaluate( () => {
		const real = host.docs.set;
		host.docs.set = async ( ...values ) => {
			if ( values[ 2 ].note ) await host.docs.delete( "cards" , values[ 1 ] );
			return real( ...values );
		};
	});
	await frame.getByLabel( "Note" , { exact: true } ).fill( "Not lost" );
	await expect( frame.locator( "#panel-typed-text" ) ).toHaveValue( "Not lost" );
	await expect( frame.locator( "#panel-typed-copy" ) ).toBeVisible();
	expect( await owner.evaluate( () => Frame.hasUnsaved ) ).toBe( true );
	await frame.locator( "#panel-missing [data-close]" ).click();
	await expect.poll( () => owner.evaluate( () => Frame.hasUnsaved ) ).toBe( false );
	expect( ids ).toHaveLength( 1 );
});

test( "cards that were added without a connection find their board" , async ( { owner , browser , host } ) => {
	const { frame: mine } = await openBoard( owner , [] );
	await newBoard( owner , mine , "Trip" );
	await addCard( mine , "Before" );
	const id = await idOfBoard( mine , "Trip" );
	const context = await browser.newContext();
	try {
		const second = await context.newPage();
		await signIn( second , await host.link() );
		const other = await openFor( second , host , `/board/${id}` );
		await expect( titlesOf( other ) ).toHaveText( [ "Before" ] );
		await goAway( second );
		await addCard( other , "Late" );
		await shareBoard( owner , mine );
		await comeBack( second );
		await isSent( second );
		const group = await groupOf( mine , id );
		const groups = async () => run( mine , async () => {
			const doc = ( await host.docs.list( "cards" ) ).find( ( one ) => one.data.title === "Late" );
			return doc ? ( await host.docs.access( "cards" , doc.id ) ).members.map( ( one ) => one.group ).filter( Boolean ) : [];
		});
		await expect.poll( groups , { timeout: 20_000 } ).toEqual( [ group ] );
		// Both browsers put the card right. If this one was first, it is asked about the group, and
		// nothing can be typed until that is answered.
		const yes = second.locator( "#ask-yes" );
		await yes.click( { timeout: 3000 } ).catch( () => {} );

		// The board is deleted while a card for it waits.
		await goAway( second );
		await addCard( other , "Orphan" );
		await mine.locator( "#board-button" ).click();
		await mine.getByRole( "menuitem" , { name: "Delete board" } ).click();
		await owner.locator( "#ask-yes" ).click();
		await expect( mine.locator( "#board-name" ) ).toHaveText( "Todo" );
		await comeBack( second );
		// It is for the group of the board, and this browser may not have been asked about that yet.
		await expect.poll( async () => {
			if ( await yes.isVisible() ) await yes.click();
			return second.evaluate( () => [ ...Waiting.entries.values() ].filter( ( { state } ) => state === "waiting" ).length );
		} , { timeout: 20_000 } ).toBe( 0 );
		await expect( other.locator( "#board-name" ) ).toHaveText( "Todo" );
		await expect( other.locator( ".host-message" ) ).toContainText( "Cards whose board is not here any more: 1" , { timeout: 20_000 } );
		await other.locator( ".host-message button" ).click();
		await expect( titlesOf( other ) ).toHaveText( [ "Orphan" ] );
		await expect( titlesOf( mine ) ).toHaveText( [ "Orphan" ] );
	} finally {
		await context.close();
	}
});

test( "sorting without a connection says what it needs, and moving asks nothing" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "B" , "A" ] , agreed: true } , async ( { mine , theirs , page } ) => {
		await goAway( page );
		await theirs.getByRole( "button" , { name: "Sort To do" } ).click();
		await theirs.getByRole( "menuitem" , { name: "By title" } ).click();
		await expect( theirs.locator( ".host-message" ) ).toContainText( "Sorting needs a connection" );
		// Nothing of the page is under the line that says so.
		await expect( page.locator( "#waiting-line" ) ).toBeVisible();
		const [ line , frame ] = await Promise.all( [ page.locator( "#waiting-line" ).boundingBox() , page.locator( "#frame-place iframe" ).boundingBox() ] );
		expect( frame.y + frame.height ).toBeLessThanOrEqual( line.y + 1 );
		for ( const [ who , one ] of [ [ page , theirs ] , [ owner , mine ] ] ) {
			await one.getByRole( "button" , { name: "A" , exact: true } ).focus();
			await who.keyboard.press( one === mine ? "Shift+ArrowRight" : "Shift+ArrowUp" );
		}
		await comeBack( page );
		await isSent( page );
		await expect( page.locator( "#waiting-line" ) ).toBeHidden();
		await expect( titlesOf( mine , "todo" ).first() ).toHaveText( "A" );
		await switchTo( mine , "Todo" );
	});
});
