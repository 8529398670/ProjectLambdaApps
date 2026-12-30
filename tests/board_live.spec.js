// Two people on one board at the same time, and what each one sees of the other.
import { addCard , cardsOf , comeBack , drag , expect , goAway , isSent , openFor , run , test , titlesOf , trip } from "./board.js";

test.use( { isAlone: "board live" } );

test( "a card that somebody else drags arrives when it is dropped, and a card that is changed is seen at once" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "One" , "Two" , "Three" ] } , async ( { mine , theirs , page } ) => {
		await expect( titlesOf( mine ) ).toHaveText( [ "One" , "Two" , "Three" ] );
		await expect( titlesOf( theirs ) ).toHaveText( [ "One" , "Two" , "Three" ] );
		// She drags the last card to the top, while the owner looks. It moves for the owner at the drop.
		await drag( page , titlesOf( theirs ).nth( 2 ) , titlesOf( theirs ).first() , 0.2 , async () => {
			await expect( titlesOf( mine ) ).toHaveText( [ "One" , "Two" , "Three" ] );
		});
		await expect( titlesOf( theirs ) ).toHaveText( [ "Three" , "One" , "Two" ] );
		await expect( titlesOf( mine ) ).toHaveText( [ "Three" , "One" , "Two" ] );

		// Then the owner drags a card, and the other sees it move after the drop only.
		await drag( owner , titlesOf( mine ).nth( 1 ) , titlesOf( mine ).first() , 0.2 , async () => {
			await expect( titlesOf( theirs ) ).toHaveText( [ "Three" , "One" , "Two" ] );
		});
		await expect( titlesOf( theirs ) ).toHaveText( [ "One" , "Three" , "Two" ] );
		await expect( titlesOf( mine ) ).toHaveText( [ "One" , "Three" , "Two" ] );
	});
});

test( "a card that is being edited is not changed under the hands of the one who edits it" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "Plan" ] } , async ( { mine , theirs , page } ) => {
		await theirs.getByRole( "button" , { name: "Plan" , exact: true } ).click();
		const note = theirs.getByLabel( "Note" );
		await note.fill( "Her words" );
		// The title is not changed by her, and the owner changes it and the list.
		await run( mine , () => host.docs.list( "cards" ).then( ( [ doc ] ) => host.docs.set( "cards" , doc.id , { title: "Plan B" , done: true } ) ).then( () => "" ) );
		await expect( theirs.getByLabel( "Title" ) ).toHaveValue( "Plan B" );
		await expect( theirs.locator( "#panel-done" ) ).toBeChecked();
		// What she typed is still in the field, and is the cursor still where it was.
		await expect( note ).toHaveValue( "Her words" );
		await note.focus();
		await page.keyboard.press( "End" );
		await page.keyboard.type( " and more" );
		await run( mine , () => host.docs.list( "cards" ).then( ( [ doc ] ) => host.docs.set( "cards" , doc.id , { title: "Plan C" } ) ).then( () => "" ) );
		await expect( theirs.getByLabel( "Title" ) ).toHaveValue( "Plan C" );
		await expect( note ).toHaveValue( "Her words and more" );
		await expect( note ).toBeFocused();
		await expect.poll( async () => ( await cardsOf( mine ) )[ "Plan C" ]?.note ).toBe( "Her words and more" );
		// Only what she changed was written, so the title of the owner is still there, and the tick.
		expect( ( await cardsOf( mine ) )[ "Plan C" ].done ).toBe( true );
		// The title that is being typed is not replaced either.
		const title = theirs.getByLabel( "Title" );
		await title.fill( "Hers" );
		await run( mine , () => host.docs.list( "cards" ).then( ( [ doc ] ) => host.docs.set( "cards" , doc.id , { note: "Owner note" } ) ).then( () => "" ) );
		await expect( title ).toHaveValue( "Hers" );
		await title.press( "Enter" );
		await expect.poll( async () => Object.keys( await cardsOf( mine ) ) ).toEqual( [ "Hers" ] );
		expect( ( await cardsOf( mine ) ).Hers.note ).toBe( "Owner note" );
	});
});

test( "both change cards while one of them is offline, and nothing is lost" , async ( { owner , browser , host } ) => {
	await trip( { owner , browser , host } , { cards: [ "Old" , "Older" ] , agreed: true } , async ( { mine , theirs , page } ) => {
		await expect( titlesOf( mine ) ).toHaveText( [ "Old" , "Older" , "First of hers" ] );
		await goAway( page );
		// She is away, and changes one card and adds one. Meanwhile the owner does the same.
		await theirs.getByRole( "button" , { name: "Done: Old" , exact: true } ).click();
		await addCard( theirs , "Hers" );
		await expect( titlesOf( theirs ) ).toHaveText( [ "Old" , "Older" , "First of hers" , "Hers" ] );
		await addCard( mine , "Mine" );
		await run( mine , () => host.docs.list( "cards" ).then( ( all ) => host.docs.set( "cards" , all.find( ( doc ) => doc.data.title === "Older" ).id , { done: true } ) ).then( () => "" ) );
		await expect( titlesOf( mine ) ).toHaveText( [ "Old" , "Older" , "First of hers" , "Mine" ] );
		await comeBack( page );
		await isSent( page );
		for ( const frame of [ mine , theirs ] ) {
			await expect( titlesOf( frame ) ).toHaveCount( 5 , { timeout: 20_000 } );
			await expect( titlesOf( frame ).filter( { hasText: /^(Mine|Hers)$/ } ) ).toHaveCount( 2 );
			await expect( frame.getByRole( "button" , { name: "Done: Old" , exact: true } ) ).toHaveAttribute( "aria-pressed" , "true" );
			await expect( frame.getByRole( "button" , { name: "Done: Older" , exact: true } ) ).toHaveAttribute( "aria-pressed" , "true" );
		}
		const all = await cardsOf( mine );
		expect( Object.keys( all ).sort() ).toEqual( [ "First of hers" , "Hers" , "Mine" , "Old" , "Older" ] );
	});
});
