// What people do with the board.
import { breakCalls , callsOf , expect , frameOf , mendCalls , openBoard , refuseCalls , test } from "./board.js";

const SIZES = { computer: { width: 1280 , height: 800 } , phone: { width: 375 , height: 667 } };

const listOf = ( frame , id ) => frame.locator( `.list[data-list="${id}"]` );
const titles = ( frame , id ) => listOf( frame , id ).locator( ".face-title" );
const panelOf = ( frame ) => frame.locator( "#panel > dialog" );
const messageOf = ( frame ) => frame.locator( ".host-message" );
const viewOf = ( frame ) => frame.evaluate( () => host.view );
const docs = ( frame ) => frame.evaluate( () => host.docs.list( "cards" ).then( ( all ) => all.map( ( doc ) => doc.data ) ) );

async function reload( page ) {
	await page.reload();
	return frameOf( page );
}

for ( const [ name , size ] of Object.entries( SIZES ) ) {
	test.describe( `on a ${name}` , () => {
		test.use( { viewport: size } );

		test( "add, edit and tick off a card" , async ( { owner } ) => {
			let { frame } = await openBoard( owner );
			const field = frame.getByRole( "textbox" , { name: "Add a card to To do" } );
			await field.fill( "Milk" );
			await field.press( "Enter" );
			await expect( field ).toBeFocused();
			await field.fill( "Bread" );
			await field.press( "Enter" );
			await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" ] );
			await expect( listOf( frame , "todo" ).locator( ".list-count" ) ).toHaveText( "2" );

			const tick = frame.getByRole( "button" , { name: "Done: Milk" } );
			await tick.click();
			await expect( tick ).toHaveAttribute( "aria-pressed" , "true" );

			await frame.getByRole( "button" , { name: "Bread" , exact: true } ).click();
			await expect( owner ).toHaveURL( /\/todo\/card\/[0-9a-f]{24}$/ );
			await frame.getByLabel( "Title" ).fill( "Rye bread" );
			await frame.getByLabel( "Note" ).fill( "Two\nloaves" );
			await frame.getByRole( "button" , { name: "Close" , exact: true } ).click();
			await expect( panelOf( frame ) ).toBeHidden();
			await expect( owner ).toHaveURL( "/todo" );

			await expect.poll( async () => ( await docs( frame ) ).find( ( card ) => card.title === "Rye bread" )?.note ).toBe( "Two\nloaves" );
			frame = await reload( owner );
			await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Rye bread" ] );
			await expect( frame.getByRole( "button" , { name: "Done: Milk" } ) ).toHaveAttribute( "aria-pressed" , "true" );
		});

		test( "move a card by dragging it" , async ( { owner } ) => {
			let { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } , { title: "Eggs" , list: "doing" } ] );
			await drag( owner , titles( frame , "todo" ).first() , titles( frame , "todo" ).last() );
			await expect( titles( frame , "todo" ) ).toHaveText( [ "Bread" , "Milk" ] );
			if ( name === "computer" ) {
				await drag( owner , titles( frame , "todo" ).last() , titles( frame , "doing" ).last() );
				await expect( titles( frame , "doing" ) ).toHaveText( [ /Milk|Eggs/ , /Milk|Eggs/ ] );
				await expect( titles( frame , "todo" ) ).toHaveText( [ "Bread" ] );
			}
			const before = await titles( frame , "doing" ).allTextContents();
			await saved( frame );
			frame = await reload( owner );
			await expect( titles( frame , "doing" ) ).toHaveText( before );
			await expect( titles( frame , "todo" ) ).toHaveText( name === "computer" ? [ "Bread" ] : [ "Bread" , "Milk" ] );
		});

		test( "sort a list" , async ( { owner } ) => {
			let { frame } = await openBoard( owner , [ { title: "pears" , done: true } , { title: "Apples" } , { title: "milk" } , { title: "Aa" , list: "done" } ] );
			const sort = async ( by ) => {
				await frame.getByRole( "button" , { name: "Sort To do" } ).click();
				await frame.getByRole( "menuitem" , { name: by } ).click();
			};
			await sort( "By title" );
			await expect( titles( frame , "todo" ) ).toHaveText( [ "Apples" , "milk" , "pears" ] );
			await frame.getByRole( "button" , { name: "Done: Apples" } ).click();
			await sort( "Finished last" );
			await expect( titles( frame , "todo" ) ).toHaveText( [ "milk" , "Apples" , "pears" ] );
			frame = await reload( owner );
			await expect( titles( frame , "todo" ) ).toHaveText( [ "milk" , "Apples" , "pears" ] );
			await expect( titles( frame , "done" ) ).toHaveText( [ "Aa" ] );
		});
	});
}

// saved waits until the last change is written.
async function saved( frame ) {
	const order = () => frame.evaluate( async () => {
		const seen = [ ...document.querySelectorAll( ".list" ) ].map( ( list ) => [ list.dataset.list , [ ...list.querySelectorAll( ".face" ) ].map( ( face ) => face.dataset.card ) ] );
		const all = ( await host.docs.list( "cards" ) ).sort( ( a , b ) => a.data.order - b.data.order );
		return seen.every( ( [ list , ids ] ) => all.filter( ( doc ) => doc.data.list === list ).map( ( doc ) => doc.id ).join() === ids.join() );
	});
	await expect.poll( order ).toBe( true );
}

const middleOf = async ( title ) => {
	const box = await title.boundingBox();
	return { x: box.x + box.width / 2 , y: box.y + box.height / 2 };
};

// The points of a drag from one card to just past the middle of another, or before it.
async function pathOf( from , to , part ) {
	const start = await middleOf( from );
	const box = await to.locator( "xpath=.." ).boundingBox();
	const end = { x: box.x + box.width - 20 , y: box.y + box.height * part };
	return Array.from( { length: 21 } , ( _ , step ) => ( { x: start.x + ( end.x - start.x ) * step / 20 , y: start.y + ( end.y - start.y ) * step / 20 } ) );
}

async function drag( page , from , to , part = 0.8 ) {
	const points = await pathOf( from , to , part );
	await page.mouse.move( points[ 0 ].x , points[ 0 ].y );
	await page.mouse.down();
	for ( const { x , y } of points ) {
		await page.mouse.move( x , y );
		await page.waitForTimeout( 15 );
	}
	await page.waitForTimeout( 200 );
	await page.mouse.up();
}

test.describe( "by touch" , () => {
	test.use( { viewport: SIZES.phone , hasTouch: true } );

	test( "a card is dragged to the next list" , async ( { owner , browserName } ) => {
		test.skip( browserName !== "chromium" , "Playwright makes real touches only in Chromium" );
		const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } , { title: "Eggs" , list: "doing" } ] );
		const devtools = await owner.context().newCDPSession( owner );
		const touch = ( type , points ) => devtools.send( "Input.dispatchTouchEvent" , { type , touchPoints: points } );
		const start = await middleOf( titles( frame , "todo" ).first() );
		await touch( "touchStart" , [ start ] );
		// A finger that moves at once scrolls.
		await owner.waitForTimeout( 600 );
		for ( let step = 1; step <= 10; step++ ) await touch( "touchMove" , [ { x: start.x + step * 3 , y: start.y + step } ] );
		// Held at the edge, the next list comes along.
		const eggs = titles( frame , "doing" ).first();
		await expect.poll( async () => {
			await touch( "touchMove" , [ { x: 368 + Math.random() , y: start.y + 10 } ] );
			return ( await eggs.boundingBox() ).x;
		} , { intervals: [ 30 ] } ).toBeLessThan( 100 );
		const box = await eggs.boundingBox();
		for ( let step = 0; step < 10; step++ ) {
			await touch( "touchMove" , [ { x: 180 , y: box.y + box.height * 0.8 + step / 2 } ] );
			await owner.waitForTimeout( 20 );
		}
		await touch( "touchEnd" , [] );
		await expect( titles( frame , "todo" ) ).toHaveText( [ "Bread" ] );
		await expect( titles( frame , "doing" ) ).toHaveCount( 2 );
		await saved( frame );
	});
});

test( "the panel moves and deletes a card" , async ( { owner } ) => {
	let { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Eggs" , list: "doing" } ] , "/card/ID" );
	await frame.getByLabel( "List" , { exact: true } ).selectOption( "Doing" );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Eggs" , "Milk" ] );
	await frame.getByRole( "button" , { name: "Delete card" } ).click();
	await expect( panelOf( frame ) ).toBeHidden();
	await expect( owner ).toHaveURL( "/todo" );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Eggs" ] );
	await saved( frame );
	frame = await reload( owner );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Eggs" ] );
});

test( "back and Escape close the panel and keep what was typed" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await titles( frame , "todo" ).click();
	await frame.getByLabel( "Title" ).fill( "Oat milk" );
	await expect( owner ).toHaveURL( /\/todo\/card\// );
	await owner.goBack();
	await expect( panelOf( frame ) ).toBeHidden();
	await expect( owner ).toHaveURL( "/todo" );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Oat milk" ] );
	await owner.goForward();
	await expect( frame.getByLabel( "Title" ) ).toHaveValue( "Oat milk" );
	// A title cannot be empty.
	await frame.getByLabel( "Title" ).fill( " " );
	await frame.getByLabel( "Note" ).fill( "Two" );
	await owner.keyboard.press( "Escape" );
	await expect( panelOf( frame ) ).toBeHidden();
	await expect( owner ).toHaveURL( "/todo" );
	await expect.poll( () => docs( frame ) ).toEqual( [ { title: "Oat milk" , note: "Two" , list: "todo" , order: 1024 , done: false } ] );
});

test( "all of a long title shows in the panel, and it stays one line" , async ( { owner } ) => {
	const long = "A title that is much longer than one line of the panel ".repeat( 3 ).trim();
	const { frame } = await openBoard( owner , [ { title: long } ] );
	await titles( frame , "todo" ).click();
	const field = frame.getByLabel( "Title" , { exact: true } );
	await expect( field ).toHaveValue( long );
	expect( await field.evaluate( ( one ) => one.scrollHeight - one.clientHeight ) ).toBeLessThanOrEqual( 1 );
	await field.fill( "Milk\n  and bread\n" );
	await field.press( "Enter" );
	await expect( panelOf( frame ) ).toBeHidden();
	await expect.poll( async () => ( await docs( frame ) )[ 0 ].title ).toBe( "Milk and bread" );
});

test( "closing the panel undoes the step that opened it" , async ( { owner } ) => {
	const { ids } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } ] );
	await owner.goto( "/" );
	await owner.getByRole( "link" , { name: "Todo" } ).click();
	let frame = await frameOf( owner );
	for ( const title of [ "Milk" , "Bread" ] ) {
		await frame.getByRole( "button" , { name: title , exact: true } ).click();
		await expect( owner ).toHaveURL( /card/ );
		await frame.getByRole( "button" , { name: "Close" , exact: true } ).click();
		await expect( owner ).toHaveURL( "/todo" );
	}
	// Opened and closed at once, the address ends at the board as well.
	await frame.evaluate( () => {
		document.querySelector( ".face-title" ).click();
		document.querySelector( ".host-panel-close" ).click();
		document.querySelector( ".face-title" ).click();
		document.querySelector( ".host-panel-close" ).click();
	});
	await frame.evaluate( () => host.go( "/" ) );
	await expect( owner ).toHaveURL( "/todo" );
	await expect( panelOf( frame ) ).toBeHidden();
	await owner.goBack();
	await expect( owner ).toHaveURL( "/" );

	// The address of a card was opened by itself, so there is no step to undo.
	await owner.goto( `/todo/card/${ids[ 0 ]}` );
	frame = await frameOf( owner );
	await owner.keyboard.press( "Escape" );
	await expect( owner ).toHaveURL( "/todo" );
	await owner.goBack();
	await expect( owner ).toHaveURL( "/" );
});

test( "the address of a card opens it in another tab" , async ( { owner , context } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } ] , "/card/ID" );
	await expect( frame.getByLabel( "Title" ) ).toHaveValue( "Milk" );
	const copy = await context.newPage();
	await copy.goto( owner.url() );
	const other = await frameOf( copy );
	await expect( other.getByLabel( "Title" ) ).toHaveValue( "Milk" );

	await copy.goto( "/todo/card/none" );
	const missing = await frameOf( copy );
	await expect( missing.getByText( "This card is not here any more." ) ).toBeVisible();
	await expect( missing.getByLabel( "Title" ) ).toBeHidden();
	await missing.getByRole( "button" , { name: "Show the board" } ).click();
	await expect( copy ).toHaveURL( "/todo" );
	await expect( panelOf( missing ) ).toBeHidden();
});

test( "a title that is HTML is shown as text" , async ( { owner } ) => {
	const title = "<img src=x onerror=alert(1)><b>Milk</b>";
	const { frame } = await openBoard( owner , [ { title } ] );
	await expect( titles( frame , "todo" ) ).toHaveText( [ title ] );
	await expect( frame.locator( "#lists img, #lists b" ) ).toHaveCount( 0 );
});

test( "a card that is not saved stays, with a message and a way to try again" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	const field = frame.getByRole( "textbox" , { name: "Add a card to To do" } );
	await field.fill( "Bread" );
	await field.press( "Enter" );
	await expect( messageOf( frame ) ).toContainText( "That was not saved." );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" ] );
	await expect( frame.getByRole( "button" , { name: "Not saved. Try again" } ) ).toBeVisible();

	// In the panel it is said too.
	await titles( frame , "todo" ).first().click();
	await frame.getByRole( "checkbox" , { name: "Done" } ).check();
	await expect( panelOf( frame ).locator( ".host-message" ) ).toContainText( "That was not saved." );
	await expect( frame.getByRole( "checkbox" , { name: "Done" } ) ).not.toBeChecked();
});

test( "nothing is made of a card that was never saved" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await refuseCalls( owner , "^docs\\." );
	const field = frame.getByRole( "textbox" , { name: "Add a card to To do" } );
	await field.fill( "Bread" );
	await field.press( "Enter" );
	await expect( messageOf( frame ) ).toContainText( "That was not saved, and the board cannot be read" );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" ] );
	await mendCalls( owner );
	await frame.getByRole( "button" , { name: "Done: Bread" } ).click();
	await expect( messageOf( frame ) ).toContainText( "That was not saved. The board shows" );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" ] );
	expect( ( await docs( frame ) ).map( ( card ) => card.title ) ).toEqual( [ "Milk" ] );
});

test( "the message goes away once the board is read again" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	const comeBack = () => frame.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await breakCalls( owner , "docs" );
	await comeBack();
	await expect( messageOf( frame ) ).toContainText( "cannot be read" );
	await mendCalls( owner );
	await comeBack();
	// Long before it would go by itself.
	await expect( messageOf( frame ) ).toBeHidden( { timeout: 4000 } );
});

test( "a board that cannot be read can be tried again" , async ( { owner } ) => {
	await openBoard( owner , [ { title: "Milk" } ] );
	await breakCalls( owner , "^docs\\." );
	await owner.goto( "/todo" );
	const frame = owner.frameLocator( "#frame-place iframe" );
	await expect( frame.getByRole( "button" , { name: "Try again" } ) ).toBeVisible();
	await mendCalls( owner );
	await frame.getByRole( "button" , { name: "Try again" } ).click();
	await expect( frame.locator( ".face-title" ) ).toHaveText( [ "Milk" ] );
});

test( "a list is numbered again when there is no room between two cards" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" , order: 1 } , { title: "Bread" , order: 1.0000001 } , { title: "Eggs" , order: 5 } ] );
	const calls = await callsOf( owner );
	await drag( owner , titles( frame , "todo" ).last() , titles( frame , "todo" ).nth( 1 ) , 0.2 );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Eggs" , "Bread" ] );
	await saved( frame );
	expect( calls.filter( ( call ) => call.verb === "docs.batch" ) ).toHaveLength( 1 );
	expect( ( await docs( frame ) ).map( ( card ) => [ card.title , card.order ] ).sort() ).toEqual( [ [ "Bread" , 3072 ] , [ "Eggs" , 2048 ] , [ "Milk" , 1024 ] ] );
});

test( "a change made elsewhere shows when the tab comes back, and stays" , async ( { owner } ) => {
	const { frame , ids } = await openBoard( owner , [ { title: "Milk" } ] , "/card/ID" );
	await frame.getByLabel( "Title" ).focus();
	await frame.evaluate( async ( id ) => {
		await host.docs.set( "cards" , id , { title: "Oat milk" , list: "doing" } );
		document.dispatchEvent( new Event( "visibilitychange" ) );
	} , ids[ 0 ] );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Oat milk" ] );
	// The field was only looked at, so closing the panel writes nothing.
	const calls = await callsOf( owner );
	await owner.keyboard.press( "Escape" );
	await expect( owner ).toHaveURL( "/todo" );
	expect( calls ).toEqual( [] );
});

test.describe( "search" , () => {
	const CARDS = [
		{ title: "Éclairs from the bakery" },
		{ title: "Milk" , note: "The BAKERY has it too" },
		{ title: "Eggs" },
		{ title: "Bread" , list: "doing" , note: "bake it" },
		{ title: "Soap" , list: "done" },
	];
	const fieldOf = ( frame ) => frame.getByRole( "textbox" , { name: "Find cards" } );
	const all = ( frame ) => frame.locator( ".face-title" );
	const found = ( frame ) => frame.locator( "#search-found" );

	test( "it finds words in titles and notes, and is emptied" , async ( { owner } ) => {
		const { frame } = await openBoard( owner , CARDS );
		const field = fieldOf( frame );
		const cross = frame.getByRole( "button" , { name: "Show all cards" } );
		for ( const [ text , titles ] of [
			[ "bak" , [ CARDS[ 0 ].title , "Milk" , "Bread" ] ],
			[ "bakery" , [ CARDS[ 0 ].title , "Milk" ] ],
			[ "eclair" , [ CARDS[ 0 ].title ] ],
			[ "  ÉCLAIR   bak " , [ CARDS[ 0 ].title ] ],
			// Only the start of a word counts.
			[ "akery" , [] ],
		]) {
			await field.fill( text );
			await expect( found( frame ) ).toHaveText( `Found: ${titles.length}` );
			await expect( all( frame ) ).toHaveText( titles );
		}
		await field.fill( "bakery" );
		await expect( listOf( frame , "todo" ).locator( ".list-count" ) ).toHaveText( "2" );
		await field.press( "Escape" );
		await expect( field ).toHaveValue( "" );
		await expect( all( frame ) ).toHaveCount( 5 );
		await expect( found( frame ) ).toHaveText( "" );
		await expect( cross ).toBeHidden();
		await field.fill( "soap" );
		await expect( all( frame ) ).toHaveText( [ "Soap" ] );
		await cross.click();
		await expect( all( frame ) ).toHaveCount( 5 );
		await expect( field ).toBeFocused();
	});

	test( "cards change during a search, and are not dragged" , async ( { owner } ) => {
		const { frame } = await openBoard( owner , CARDS );
		await fieldOf( frame ).fill( "bakery" );
		await expect( all( frame ) ).toHaveCount( 2 );
		await expect( frame.locator( ".host-list-move" ).first() ).toBeHidden();
		await drag( owner , titles( frame , "todo" ).first() , titles( frame , "todo" ).last() );
		await expect( titles( frame , "todo" ) ).toHaveText( [ CARDS[ 0 ].title , "Milk" ] );

		// The panel moves a card, behind all the cards there and not only those shown.
		await frame.getByRole( "button" , { name: "Milk" , exact: true } ).click();
		await frame.getByLabel( "List" , { exact: true } ).selectOption( { label: "Done" } );
		await frame.getByRole( "button" , { name: "Close" , exact: true } ).click();
		await expect( titles( frame , "done" ) ).toHaveText( [ "Milk" ] );
		await frame.getByRole( "button" , { name: "Done: Milk" } ).click();
		await expect( frame.getByRole( "button" , { name: "Done: Milk" } ) ).toHaveAttribute( "aria-pressed" , "true" );

		// One that no longer has the words goes.
		await frame.getByRole( "button" , { name: "Milk" , exact: true } ).click();
		await frame.getByLabel( "Note" ).fill( "" );
		await frame.getByRole( "button" , { name: "Close" , exact: true } ).click();
		await expect( all( frame ) ).toHaveText( [ CARDS[ 0 ].title ] );

		// A new card is always seen.
		const add = frame.getByRole( "textbox" , { name: "Add a card to Doing" } );
		await add.fill( "Butter" );
		await add.press( "Enter" );
		await expect( fieldOf( frame ) ).toHaveValue( "" );
		await expect( titles( frame , "doing" ) ).toHaveText( [ "Bread" , "Butter" ] );
		await expect( titles( frame , "done" ) ).toHaveText( [ "Soap" , "Milk" ] );
		await saved( frame );
		await drag( owner , titles( frame , "doing" ).first() , titles( frame , "doing" ).last() );
		await expect( titles( frame , "doing" ) ).toHaveText( [ "Butter" , "Bread" ] );
	});

	test( "a search that fails says so, and can be tried again" , async ( { owner } ) => {
		const { frame } = await openBoard( owner , CARDS );
		await breakCalls( owner , "^docs\\." );
		await fieldOf( frame ).fill( "soap" );
		await expect( messageOf( frame ) ).toContainText( "could not be searched" );
		await mendCalls( owner );
		await frame.getByRole( "button" , { name: "Try again" } ).click();
		await expect( all( frame ) ).toHaveText( [ "Soap" ] );
		await expect( messageOf( frame ) ).toBeHidden();
	});

	test.describe( "on a phone" , () => {
		test.use( { viewport: SIZES.phone } );

		test( "the first list with a card that was found comes into view" , async ( { owner } ) => {
			const { frame } = await openBoard( owner , CARDS );
			await fieldOf( frame ).fill( "soap" );
			await expect( all( frame ) ).toHaveText( [ "Soap" ] );
			await expect.poll( async () => ( await all( frame ).boundingBox() ).x ).toBeLessThan( SIZES.phone.width / 2 );
		});
	});
});

// The note of a card

const noteOf = ( frame ) => frame.evaluate( () => host.docs.list( "cards" ).then( ( all ) => all.map( ( doc ) => doc.data.note ) ) );

test( "a note is saved when typing stops, with no other step" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await titles( frame , "todo" ).click();
	await frame.getByLabel( "Note" ).pressSequentially( "a note that took a while" );
	await expect.poll( () => noteOf( frame ) ).toEqual( [ "a note that took a while" ] );
	await expect( frame.getByLabel( "Note" ) ).toBeFocused();
});

test( "a note is on its way before Home is pressed, and Home does not stop it" , async ( { owner , host: machine } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await titles( frame , "todo" ).click();
	// A slow line, so that the write is still going when the page is closed.
	machine.tunnel.delay = 1500;
	const sent = owner.waitForRequest( ( request ) => request.url().includes( "/_host/sealed" ) );
	await frame.getByLabel( "Note" ).pressSequentially( "typed, then home" );
	await sent;
	await owner.locator( "#bar a, #bar button" ).first().click();
	await owner.locator( ".shell-app" ).first().waitFor();
	machine.tunnel.delay = 0;
	await owner.goto( "/todo" );
	const after = await frameOf( owner );
	await expect.poll( () => noteOf( after ) ).toEqual( [ "typed, then home" ] );
});

test( "one note is never written twice at once, and the last text wins" , async ( { owner , host: machine } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await titles( frame , "todo" ).click();
	await frame.evaluate( () => {
		const set = host.docs.set;
		const all = { now: 0 , most: 0 };
		window.watched = all;
		host.docs.set = ( ...input ) => {
			all.now++;
			all.most = Math.max( all.most , all.now );
			return set( ...input ).finally( () => { all.now--; } );
		};
	});
	machine.tunnel.delay = 700;
	const note = frame.getByLabel( "Note" );
	for ( const text of [ "one" , "one two" , "one two three" ] ) {
		await note.fill( text );
		// Longer than the quiet time, so that each one is written while the one before is going on.
		await owner.waitForTimeout( 700 );
	}
	machine.tunnel.delay = 0;
	await expect.poll( () => noteOf( frame ) ).toEqual( [ "one two three" ] );
	expect( await frame.evaluate( () => window.watched.most ) ).toBe( 1 );
});

test( "a note that cannot be saved stays, says so, and is saved when the line is back" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" , note: "old" } ] );
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	await titles( frame , "todo" ).click();
	const note = frame.getByLabel( "Note" );
	await note.fill( "half an hour of writing" );
	await expect( frame.locator( "#panel-note-field .host-field-error" ) ).toBeVisible();
	// Reading works, and gives the old note.
	await frame.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await frame.getByLabel( "Title" ).focus();
	await expect( note ).toHaveValue( "half an hour of writing" );
	// The next change is tried at once.
	await note.pressSequentially( " more" );
	await expect( note ).toHaveValue( "half an hour of writing more" );
	await expect( frame.locator( "#panel-note-field .host-field-error" ) ).toBeVisible();
	await mendCalls( owner );
	await expect.poll( () => noteOf( frame ) , { timeout: 15_000 } ).toEqual( [ "half an hour of writing more" ] );
	await expect( frame.locator( "#panel-note-field .host-field-error" ) ).toBeHidden();
});

test( "a note that failed is told on its card when the panel is closed" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	await titles( frame , "todo" ).click();
	await frame.getByLabel( "Note" ).fill( "kept" );
	await frame.getByRole( "button" , { name: "Close" , exact: true } ).click();
	const again = frame.getByRole( "button" , { name: "Not saved. Try again" } );
	await expect( again ).toBeVisible();
	await mendCalls( owner );
	await again.click();
	await expect.poll( () => noteOf( frame ) ).toEqual( [ "kept" ] );
	await expect( again ).toBeHidden();
});

test( "another device changes a note that is not being edited, and never one that was typed" , async ( { owner , context } ) => {
	const { frame , ids } = await openBoard( owner , [ { title: "Milk" , note: "first" } ] , "/card/ID" );
	// Another tab has its own connection, which stays whole.
	const copy = await context.newPage();
	await copy.goto( "/todo" );
	const other = await frameOf( copy );
	const elsewhere = async ( note ) => {
		await other.evaluate( ( [ id , note ] ) => host.docs.set( "cards" , id , { note } ) , [ ids[ 0 ] , note ] );
		await frame.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	};
	const note = frame.getByLabel( "Note" );
	await note.focus();
	await elsewhere( "from another device" );
	await expect( note ).toHaveValue( "from another device" );

	// What was typed is not saved. What is read is put together with it and never replaces it.
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	await note.fill( "typed here" );
	await expect( frame.locator( "#panel-note-field .host-field-error" ) ).toBeVisible();
	await elsewhere( "again from another device" );
	await owner.waitForTimeout( 500 );
	await expect( note ).toHaveValue( "again from another device typed here" );
	await frame.getByLabel( "Title" ).focus();
	await elsewhere( "and once more" );
	await owner.waitForTimeout( 500 );
	await expect( note ).toHaveValue( "and once more typed here" );
	await mendCalls( owner );
	await expect.poll( () => noteOf( frame ) , { timeout: 15_000 } ).toEqual( [ "and once more typed here" ] );
});

// Cards that are added

test( "cards that were not saved stay, say so, and can be sent again" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	const field = frame.getByRole( "textbox" , { name: "Add a card to To do" } );
	for ( const title of [ "Bread" , "Eggs" ] ) {
		await field.fill( title );
		await field.press( "Enter" );
	}
	await expect( frame.getByRole( "button" , { name: "Not saved. Try again" } ) ).toHaveCount( 2 );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" , "Eggs" ] );
	await mendCalls( owner );
	await frame.getByRole( "button" , { name: "Not saved. Try again" } ).first().click();
	await expect( frame.getByRole( "button" , { name: "Not saved. Try again" } ) ).toHaveCount( 1 );
	await frame.getByRole( "button" , { name: "Not saved. Try again" } ).click();
	await expect( frame.getByRole( "button" , { name: "Not saved. Try again" } ) ).toHaveCount( 0 );
	await saved( frame );
	const after = await reload( owner );
	await expect( titles( after , "todo" ) ).toHaveText( [ "Milk" , "Bread" , "Eggs" ] );
});

test( "a card that was not saved can be deleted without asking the host" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	const field = frame.getByRole( "textbox" , { name: "Add a card to To do" } );
	await field.fill( "Bread" );
	await field.press( "Enter" );
	await frame.getByRole( "button" , { name: "Not saved. Try again" } ).waitFor();
	await titles( frame , "todo" ).last().click();
	await frame.getByRole( "button" , { name: "Delete card" } ).click();
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" ] );
	await mendCalls( owner );
	await frame.evaluate( () => document.dispatchEvent( new Event( "visibilitychange" ) ) );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" ] );
});

// Long titles

for ( const [ what , title ] of [ [ "3000 letters" , "x".repeat( 3000 ) ] , [ "words" , "word ".repeat( 600 ) ] , [ "300 lines" , Array.from( { length: 300 } , ( _ , at ) => `line ${at}` ).join( "\n" ) ] ] ) {
	test( `a title of ${what} takes six lines at most on the board, and all of it shows in the panel` , async ( { owner } ) => {
		const { frame } = await openBoard( owner , [ { title } , { title: "Milk" } ] );
		const text = titles( frame , "todo" ).first().locator( "span" );
		const { height , line } = await text.evaluate( ( one ) => ( { height: one.getBoundingClientRect().height , line: parseFloat( getComputedStyle( one ).lineHeight ) } ) );
		expect( height ).toBeLessThanOrEqual( line * 6 + 1 );
		expect( height ).toBeGreaterThan( line * 5 );
		await titles( frame , "todo" ).first().click();
		// The field is only as long as it has to be, and the rest is there by scrolling.
		await expect( frame.getByLabel( "Title" ) ).toHaveValue( title );
		await owner.keyboard.press( "Escape" );
		await expect( panelOf( frame ) ).toBeHidden();
		await saved( frame );
		expect( ( await docs( frame ) ).map( ( card ) => card.title ) ).toContain( title );
	});
}

// The keyboard

test( "the focus goes back to the card that the panel was opened from" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } , { title: "Eggs" } ] );
	const bread = frame.getByRole( "button" , { name: "Bread" , exact: true } );
	// The next step waits until the address has followed, or it can undo this one.
	const view = () => frame.evaluate( () => host.view );
	await bread.focus();
	await owner.keyboard.press( "Enter" );
	await expect( panelOf( frame ) ).toBeVisible();
	await expect.poll( view ).toMatch( /^\/card\// );
	await owner.keyboard.press( "Escape" );
	await expect( panelOf( frame ) ).toBeHidden();
	await expect.poll( view ).toBe( "/" );
	await expect( owner ).toHaveURL( "/todo" );
	await expect( bread ).toBeFocused();
	await bread.click();
	await expect.poll( view ).toMatch( /^\/card\// );
	await frame.getByRole( "button" , { name: "Close" , exact: true } ).click();
	await expect.poll( view ).toBe( "/" );
	await expect( owner ).toHaveURL( "/todo" );
	await expect( bread ).toBeFocused();

	// A card that is deleted leaves the focus with the one beside it.
	const remove = async ( name ) => {
		await frame.getByRole( "button" , { name , exact: true } ).click();
		await expect.poll( view ).toMatch( /^\/card\// );
		await frame.getByRole( "button" , { name: "Delete card" } ).click();
		await expect.poll( view ).toBe( "/" );
		await expect( owner ).toHaveURL( "/todo" );
	};
	await remove( "Bread" );
	await expect( frame.getByRole( "button" , { name: "Eggs" , exact: true } ) ).toBeFocused();
	await remove( "Eggs" );
	await expect( frame.getByRole( "button" , { name: "Milk" , exact: true } ) ).toBeFocused();
	await remove( "Milk" );
	await expect( frame.getByRole( "textbox" , { name: "Add a card to To do" } ) ).toBeFocused();
});

test( "Escape closes the sort menu and the focus goes back to its button" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	const [ button , item ] = [ frame.getByRole( "button" , { name: "Sort To do" } ) , frame.getByRole( "menuitem" , { name: "By title" } ) ];
	await button.focus();
	await owner.keyboard.press( "Enter" );
	await expect( item ).toBeFocused();
	await owner.keyboard.press( "Escape" );
	await expect( item ).toBeHidden();
	await expect( button ).toBeFocused();
});

test( "every task with the keyboard alone" , async ( { owner , browserName } ) => {
	test.skip( browserName === "webkit" , "Tab leaves out buttons there, unless a setting of Safari says otherwise" );
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Eggs" , list: "doing" } ] );
	const press = async ( ...keys ) => { for ( const key of keys ) await owner.keyboard.press( key ); };
	const button = ( name ) => frame.getByRole( "button" , { name , exact: true } );

	// From the bar to the page, and add. The next key counts in the bar only once that has the focus.
	await press( "ControlOrMeta+/" );
	await expect( owner.locator( "#bar-home" ) ).toBeFocused();
	await press( "n" );
	await expect( frame.getByRole( "textbox" , { name: "Add a card to To do" } ) ).toBeFocused();
	for ( const title of [ "Bread" , "Soap" ] ) {
		await owner.keyboard.type( title );
		await press( "Enter" );
	}
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" , "Soap" ] );

	// Move with the keys and with the menu.
	await press( "Shift+Tab" , "Shift+Tab" );
	await expect( button( "Soap" ) ).toBeFocused();
	await press( "Shift+ArrowUp" );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Soap" , "Bread" ] );
	await expect( button( "Soap" ) ).toBeFocused();
	await expect( owner.locator( "#announced" ) ).toHaveText( "Soap moved, 2 of 3" );
	await press( "Shift+ArrowDown" );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" , "Soap" ] );
	// There is no place below the last one, and no list before the first one.
	await press( "Shift+ArrowDown" , "Shift+ArrowLeft" , "Shift+ArrowRight" );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Eggs" , "Soap" ] );
	await expect( button( "Soap" ) ).toBeFocused();
	await press( "Tab" , "Enter" );
	await expect( frame.getByRole( "menuitem" , { name: "Move up" } ) ).toBeFocused();
	await press( "Enter" );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Soap" , "Eggs" ] );
	await expect( button( "Move Soap" ) ).toBeFocused();

	// Tick off, and edit.
	await press( "Shift+Tab" , "Shift+Tab" , "Space" );
	await expect( button( "Done: Soap" ) ).toHaveAttribute( "aria-pressed" , "true" );
	await press( "Tab" , "Enter" );
	await expect.poll( () => viewOf( frame ) ).toMatch( /^\/card\// );
	await press( "Tab" );
	await expect( frame.getByLabel( "Title" ) ).toBeFocused();
	await press( "ControlOrMeta+a" );
	await owner.keyboard.type( "Shampoo" );
	await press( "Tab" );
	await owner.keyboard.type( "The green one" );
	await press( "Escape" );
	await expect.poll( () => viewOf( frame ) ).toBe( "/" );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Shampoo" , "Eggs" ] );
	await expect( button( "Shampoo" ) ).toBeFocused();

	// Search.
	await press( "/" );
	await owner.keyboard.type( "green" );
	await expect( frame.locator( ".face-title" ) ).toHaveText( [ "Shampoo" ] );
	await press( "Escape" );
	await expect( frame.locator( ".face-title" ) ).toHaveCount( 4 );
	await saved( frame );

	// Delete, and undo.
	await button( "Shampoo" ).focus();
	await press( "Enter" );
	await expect.poll( () => viewOf( frame ) ).toMatch( /^\/card\// );
	// A field for a day has a stop for each of its parts, and how many is up to the browser.
	const last = frame.getByRole( "button" , { name: "Delete card" , exact: true } );
	for ( let left = 14; left > 0 && !await last.evaluate( ( button ) => button === document.activeElement ); left-- ) await press( "Tab" );
	await expect( button( "Delete card" ) ).toBeFocused();
	await press( "Enter" );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Eggs" ] );
	await expect( button( "Eggs" ) ).toBeFocused();
	await expect.poll( async () => ( await docs( frame ) ).length ).toBe( 3 );
	await press( "ControlOrMeta+z" );
	await expect( titles( frame , "doing" ) ).toHaveText( [ "Shampoo" , "Eggs" ] );
	const after = await reload( owner );
	await expect( titles( after , "doing" ) ).toHaveText( [ "Shampoo" , "Eggs" ] );
	expect( ( await docs( after ) ).find( ( { title } ) => title === "Shampoo" ).note ).toBe( "The green one" );
});

// Undo and history, for which the board has no code of its own

test( "Undo in the message brings a deleted card back, and only that" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" , note: "Oat" } , { title: "Bread" } ] );
	const undo = messageOf( frame ).getByRole( "button" , { name: "Undo" } );
	const remove = async () => {
		await titles( frame , "todo" ).first().click();
		await expect.poll( () => viewOf( frame ) ).toMatch( /^\/card\// );
		await frame.getByRole( "button" , { name: "Delete card" } ).click();
		await expect( titles( frame , "todo" ) ).toHaveText( [ "Bread" ] );
	};
	await remove();
	await undo.click();
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" ] );
	expect( ( await docs( frame ) ).find( ( { title } ) => title === "Milk" ).note ).toBe( "Oat" );

	// After another change it would take back that one, so the button is gone.
	await remove();
	await expect( undo ).toBeVisible();
	const tick = frame.getByRole( "button" , { name: "Done: Bread" } );
	await tick.click();
	await expect( undo ).toBeHidden();
	await expect.poll( async () => ( await docs( frame ) ).map( ( { done } ) => done ) ).toEqual( [ true ] );
	await frame.evaluate( () => host.undo() );
	await expect( tick ).toHaveAttribute( "aria-pressed" , "false" );
	await frame.evaluate( () => host.undo() );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" ] );
});

test( "a deletion that fails takes nothing else back" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } ] );
	await titles( frame , "todo" ).first().click();
	await refuseCalls( owner , "^docs\\.(delete|put|batch)$" );
	await frame.getByRole( "button" , { name: "Delete card" } ).click();
	await expect( messageOf( frame ) ).toContainText( "That was not saved." );
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Milk" , "Bread" ] );
	await mendCalls( owner );
	expect( await docs( frame ) ).toHaveLength( 2 );
});

test( "the board opens after an undo of the first visit" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await frame.evaluate( () => host.docs.delete( "boards" , "main" ) );
	await expect( titles( await reload( owner ) , "todo" ) ).toHaveText( [ "Milk" ] );
});

test( "the board shows how it was" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await frame.getByRole( "button" , { name: "Done: Milk" } ).click();
	await expect.poll( async () => ( await docs( frame ) )[ 0 ].done ).toBe( true );
	await frame.evaluate( () => host.showHistory() );
	// The newest one is the tick, and the one before it made the card.
	await owner.locator( "#history dialog" ).getByRole( "button" , { name: /^Show how it was/ } ).nth( 1 ).click();
	await expect( owner.locator( "#past" ) ).toBeVisible();
	await owner.waitForFunction( () => !Frame.old && Frame.port );
	const before = await frameOf( owner );
	await expect( before.getByRole( "button" , { name: "Done: Milk" } ) ).toHaveAttribute( "aria-pressed" , "false" );
});

test( "a note that waits behind a change that failed is still saved" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	await titles( frame , "todo" ).click();
	// All in one step, so that the note is in the queue behind the change that fails.
	await frame.evaluate( () => {
		document.getElementById( "panel-done" ).click();
		const note = document.getElementById( "panel-note" );
		note.focus();
		note.value = "waited";
		note.dispatchEvent( new Event( "input" ) );
		note.blur();
	});
	await expect( frame.locator( "#panel-note-field .host-field-error" ) ).toBeVisible();
	await mendCalls( owner );
	await expect.poll( () => noteOf( frame ) , { timeout: 15_000 } ).toEqual( [ "waited" ] );
});

test( "an undo by keyboard leaves the focus on the card" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } ] );
	// The keys work once the page has said which ones it has.
	await frame.waitForFunction( async () => ( await host.shortcuts.list() ).some( ( { id } ) => id === "right" ) );
	const card = frame.locator( ".face-title" , { hasText: "Milk" } );
	// The shell covers the page until its first picture is there.
	await expect( async () => { await card.focus(); await expect( card ).toBeFocused( { timeout: 200 } ); } ).toPass();
	await owner.keyboard.press( "Shift+ArrowRight" );
	await expect( frame.locator( ".list" ).nth( 1 ).locator( ".face" ) ).toHaveCount( 1 );
	await expect( card ).toBeFocused();
	await owner.keyboard.press( "ControlOrMeta+z" );
	await expect( frame.locator( ".list" ).first().locator( ".face" ) ).toHaveCount( 2 );
	await expect( card ).toBeFocused();
});

test( "a board is looked at as it was, and put back to that" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } ] );
	const all = ( frame ) => Promise.all( [ 0 , 1 ].map( ( at ) => frame.locator( ".list" ).nth( at ).locator( ".face-title" ).allTextContents() ) );
	const before = await all( frame );
	// The keys work once the page has said which ones it has.
	await frame.waitForFunction( async () => ( await host.shortcuts.list() ).some( ( { id } ) => id === "right" ) );
	const action = await owner.evaluate( async () => ( await Undo.ask( Page.current , "actions.list" , { limit: 1 } ) ).items[ 0 ].action );
	await frame.locator( ".face-title" , { hasText: "Milk" } ).focus();
	await owner.keyboard.press( "Shift+ArrowRight" );
	await expect( frame.locator( ".list" ).nth( 1 ).locator( ".face" ) ).toHaveCount( 1 );
	await frame.evaluate( async () => {
		const items = await host.docs.list( "cards" );
		await host.docs.delete( "cards" , items.find( ( { data } ) => data.title === "Bread" ).id );
	});
	await owner.goto( "/todo" );
	const after = await all( await frameOf( owner ) );
	expect( after ).not.toEqual( before );

	// The oldest state with both cards is in the list of the shell.
	await owner.locator( "#bar-menu" ).click();
	await owner.locator( "#bar-history" ).click();
	const at = await owner.evaluate( async ( action ) => ( await Undo.ask( Page.current , "actions.list" , { limit: 50 } ) ).items.findIndex( ( one ) => one.action === action ) , action );
	await owner.locator( "#history dialog .shell-row" ).nth( at ).getByRole( "button" , { name: /^Show how it was/ } ).click();
	await expect( owner.locator( "#past" ) ).toBeVisible();
	await expect.poll( async () => all( await frameOf( owner ) ) ).toEqual( before );
	await owner.locator( "#past-back" ).click();
	await owner.locator( "#ask-yes" ).click();
	await expect( owner.locator( "#past" ) ).toBeHidden();
	await expect.poll( async () => all( await frameOf( owner ) ) ).toEqual( before );
	await owner.keyboard.press( "ControlOrMeta+z" );
	await expect.poll( async () => all( await frameOf( owner ) ) ).toEqual( after );
});

test( "the card after a deleted one is there to be pressed" , async ( { owner } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } , { title: "Bread" } , { title: "Eggs" } ] );
	await frame.getByRole( "button" , { name: "Milk" , exact: true } ).click();
	await frame.getByRole( "button" , { name: "Delete card" } ).click();
	await expect( titles( frame , "todo" ) ).toHaveText( [ "Bread" , "Eggs" ] );
	await expect.poll( () => viewOf( frame ) ).toBe( "/" );
	await frame.getByRole( "button" , { name: "Bread" , exact: true } ).click();
	await expect.poll( () => viewOf( frame ) ).toMatch( /^\/card\// );
	// This leaves out what the browser does not draw.
	expect( await frame.locator( '.list[data-list="todo"]' ).evaluate( ( list ) => list.innerText ) ).toMatch( /Bread[^]*Eggs/ );
});
