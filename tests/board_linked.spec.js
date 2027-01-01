// Boards of two linked instances in one page.
import { accountOf , addCard , cardsOf , comeBack , expect , frameOf , goAway , groupOf , idOfBoard , isSent , newBoard , openFor , run , switchTo , test , titlesOf , together } from "./board.js";
import { claudeOf , withExtension } from "./outside.js";

test.use( { isAlone: "board linked" } );
test.setTimeout( 150_000 );

// agree has somebody say yes to every question, but not to one that wants a text.
const agree = ( page ) => page.evaluate( () => {
	const { show } = Ask;
	Ask.show = ( ...given ) => given[ 4 ]?.value === undefined ? Promise.resolve( true ) : show.apply( Ask , given );
});

// second makes an instance with Todo and a place for the owner in it.
const second = ( owner , name ) => owner.evaluate( async ( name ) => {
	const here = Page.current.instance.id;
	const [ { items: apps } , { items: collections } ] = await Promise.all( [ Transport.send( "apps.all" ) , Transport.send( "collections.all" ) ] );
	const { instance } = await Transport.send( "instances.make" , { name , from: here , apps: apps.filter( ( one ) => one.slug === "todo" ).map( ( { id } ) => id ) , collections: collections.filter( ( one ) => one.instance.id === here ).map( ( one ) => one.name ) } );
	const account = await InstanceList.makeAccount( instance.id , "Sam" , "owner" );
	const { short_name: short } = ( await Transport.send( "instances.all" ) ).items.find( ( { id } ) => id === instance.id );
	return { here , there: instance.id , account , short };
} , name );

const link = ( owner , from , to ) => owner.evaluate( async ( [ from , to ] ) => {
	await Transport.send( "links_between.save" , { from: { instance: from } , to: { instance: to } , sees: true , shares: true , opens: true , counts: true , role: "user" } );
	await Linked.keepUp();
	return ( await Transport.send( "links_between.list" ) ).items[ 0 ].id;
} , [ from , to ] );

// openThere opens Todo with the owner's account of the other instance.
async function openThere( page , account ) {
	await page.evaluate( ( account ) => { Switch.open( account , "/todo" ); } , account );
	await page.waitForFunction( ( account ) => Page.current?.me.id === account , account );
	return frameOf( page );
}

const menuOf = async ( page , frame ) => {
	await frame.locator( "#board-button" ).click();
	const names = await frame.getByRole( "menuitem" ).allTextContents();
	await page.keyboard.press( "Escape" );
	return names;
};

const reminders = ( frame , more = {} ) => frame.evaluate( async ( more ) => ( await host.schedules.list( { prefix: "card:" , ...more } ) ).items.map( ( { input } ) => input.card ) , more );

test( "two first boards and a shared one of a linked instance work as one" , async ( { owner , browser , host } ) => {
	await together( { owner , browser , host } , "Nora" , async ( { page , context: hers } ) => {
		// Nora is the first at Todo in this instance, so its first board is hers.
		let theirs = await openFor( page , host );
		await addCard( theirs , "Hers" );
		expect( await idOfBoard( theirs , undefined ) ).toBe( "main" );
		await owner.goto( `${host.address}/slides` );
		await owner.waitForFunction( () => typeof Page === "object" && Page.current );
		const { here , there , account , short } = await second( owner , "Office" );
		await agree( owner );
		await agree( page );
		const id = await link( owner , here , there );
		await expect.poll( () => page.evaluate( () => Page.current.sides.length ) , { timeout: 20_000 } ).toBe( 1 );
		const guest = await page.evaluate( () => Page.current.sides[ 0 ].me.id );
		expect( guest ).not.toBe( await accountOf( theirs ) );

		// The first board of the other instance, which has the same ID as the first one of this, and a second.
		let mine = await openThere( owner , account );
		await agree( owner );
		const share = async ( name ) => {
			await mine.locator( "#share-button" ).click();
			await expect( mine.locator( "#people-button" ) ).toBeVisible();
			await expect( mine.locator( "#share-button" ) ).toBeHidden( { timeout: 30_000 } );
			const group = await groupOf( mine , name );
			await run( mine , ( group , guest ) => host.groups.change( group , { account: guest , can: "change" } ).then( () => "" ) , group , guest );
		};
		await addCard( mine , "Office one" );
		await mine.locator( "#board-button" ).click();
		await mine.getByRole( "menuitem" , { name: "Rename board" } ).click();
		await owner.locator( "#ask-input" ).fill( "Front desk" );
		await owner.locator( "#ask-yes" ).click();
		await expect( mine.locator( "#board-name" ) ).toHaveText( "Front desk" );
		await share( "main" );
		await newBoard( owner , mine , "Plans" );
		await addCard( mine , "B plan" );
		await addCard( mine , "A plan" );
		await share( await idOfBoard( mine , "Plans" ) );

		// Nora has all three, and the cards of the two first boards stay apart.
		theirs = await openFor( page , host );
		await agree( page );
		await expect.poll( async () => ( await menuOf( page , theirs ) ).filter( ( name ) => name.includes( `(${short})` ) ).sort() , { timeout: 20_000 } ).toEqual( [ `Front desk (${short})` , `Plans (${short})` ] );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Hers" ] );
		const go = async ( name ) => {
			await theirs.locator( "#board-button" ).click();
			await theirs.getByRole( "menuitem" , { name: `${name} (${short})` } ).click();
			await expect( theirs.locator( "#board-name" ) ).toHaveText( name );
		};
		await go( "Front desk" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Office one" ] );

		// A new card goes beside its board, live, and is hers there.
		await addCard( theirs , "From Nora" );
		await switchTo( mine , "Front desk" );
		await expect( titlesOf( mine ) ).toHaveText( [ "Office one" , "From Nora" ] );
		const stored = ( await cardsOf( mine ) )[ "From Nora" ];
		expect( stored.board ).toBeUndefined();

		// Renaming it changes that board and not her own first one.
		await theirs.locator( "#board-button" ).click();
		await theirs.getByRole( "menuitem" , { name: "Rename board" } ).click();
		await page.locator( "#ask-input" ).fill( "Reception" );
		await page.locator( "#ask-yes" ).click();
		await expect( mine.locator( "#board-name" ) ).toHaveText( "Reception" );
		expect( await run( theirs , () => host.docs.get( "boards" , "main" ).then( ( { data } ) => data.name ?? "" ) ) ).toBe( "" );

		// A reminder is made where the card is, in her name there, and goes with the day.
		await theirs.locator( ".face-title" , { hasText: "From Nora" } ).click();
		const day = theirs.locator( "#panel input[type=date]" );
		await day.fill( "2090-03-01" );
		await day.dispatchEvent( "change" );
		await expect.poll( () => reminders( theirs , { instance: short } ) , { timeout: 15_000 } ).toHaveLength( 1 );
		expect( await reminders( theirs ) ).toEqual( [] );
		await expect.poll( async () => ( await cardsOf( mine ) )[ "From Nora" ].due_by ).toBe( guest );
		await theirs.locator( "#panel-due-remove" ).click();
		await expect.poll( () => reminders( theirs , { instance: short } ) , { timeout: 15_000 } ).toEqual( [] );
		await page.keyboard.press( "Escape" );

		// The lambda sorts the list of a board there.
		await go( "Plans" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "B plan" , "A plan" ] );
		await theirs.locator( '.list[data-list="todo"] .list-sort > button' ).click();
		await theirs.locator( '.list[data-list="todo"] [data-by="title"]' ).click();
		await expect( titlesOf( theirs ) ).toHaveText( [ "A plan" , "B plan" ] , { timeout: 20_000 } );
		await switchTo( mine , "Plans" );
		await expect( titlesOf( mine ) ).toHaveText( [ "A plan" , "B plan" ] );

		// Undo takes back a change there.
		await theirs.locator( ".face-tick" ).first().click();
		await expect( mine.locator( ".face.is-done" ) ).toHaveCount( 1 );
		await run( theirs , () => host.undo().then( () => "" ) );
		await expect( mine.locator( ".face.is-done" ) ).toHaveCount( 0 );

		// A card that is added without a connection gets there later.
		await goAway( page );
		await addCard( theirs , "Offline" );
		await comeBack( page );
		await isSent( page );
		await expect( titlesOf( mine ) ).toHaveText( [ "A plan" , "B plan" , "Offline" ] , { timeout: 20_000 } );

		// Claude and the extension add cards there with her account of that instance. The extension has
		// the boards of both.
		if ( process.env.TEST_LEVEL !== "private" ) {
			const plans = await idOfBoard( mine , "Plans" );
			const other = await hers.newPage();
			await openFor( other , host );
			const claude = await claudeOf( other , "Todo · Nora · Office" );
			expect( await claude.use( "add-card" , { title: "From Claude" , board: plans , due: "2090-03-01" } ) ).toMatchObject( { reminder: true } );
			await withExtension( host , async ( { context , id , press , connect , errors } ) => {
				const settings = await context.newPage();
				await settings.goto( `chrome-extension://${id}/connect.html` );
				await settings.locator( "#address" ).fill( host.address );
				await connect( settings , other , await accountOf( theirs ) );
				await settings.locator( "#another" ).click();
				await connect( settings , other , guest );
				const popup = await press();
				await expect( popup.locator( "#board option" ) ).toHaveCount( 3 );
				await popup.locator( "#board" ).selectOption( { label: "Plans" } );
				await popup.locator( "#title" ).fill( "From the extension" );
				await popup.locator( "#title" ).press( "Enter" );
				await expect( popup.locator( "#said" ) ).toHaveText( "Added" );
				expect( errors ).toEqual( [] );
			});
			await other.close();
			// Her page puts what only she has on the board of everybody.
			for ( const title of [ "From Claude" , "From the extension" ] ) await expect( titlesOf( mine ).filter( { hasText: title } ) ).toHaveCount( 1 , { timeout: 20_000 } );
		}

		// The link ends while a card is open. What is hers is still there, and nothing of the other.
		await theirs.locator( ".face-title" , { hasText: "A plan" } ).click();
		await owner.evaluate( ( id ) => Transport.send( "links_between.end" , { id } ).then( () => "" ) , id );
		await expect.poll( async () => Object.keys( await cardsOf( theirs ) ) , { timeout: 30_000 } ).toEqual( [ "Hers" ] );
		await page.keyboard.press( "Escape" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Hers" ] , { timeout: 20_000 } );
		expect( ( await menuOf( page , theirs ) ).join() ).not.toContain( short );
		await expect( titlesOf( mine ) ).toContainText( [ "A plan" , "B plan" , "Offline" ] );
	});
});
