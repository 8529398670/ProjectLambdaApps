// Both apps opened while the host cannot be reached.
import { isKept , keptFrameOf , openAway } from "../../ProjectLambda/tests/browser/fixtures.js";
import { comeBack , isSent } from "../../ProjectLambda/tests/browser/waiting.js";
import { expect , openBoard , test } from "./board.js";
import { appFrameOf , dataOf , openDeck } from "./slides.js";

const titles = ( frame ) => frame.locator( '.list[data-list="todo"] .face-title' );

test( "the board opens without the host and takes a card" , async ( { owner , host } ) => {
	const { frame } = await openBoard( owner , [ { title: "Milk" } ] );
	await expect( titles( frame ) ).toHaveText( [ "Milk" ] );
	await isKept( owner , "/todo" );
	const kept = await openAway( owner , `${host.address}/todo` );
	await expect( titles( kept ) ).toHaveText( [ "Milk" ] );
	const field = kept.getByRole( "textbox" , { name: "Add a card to To do" } );
	await field.fill( "Bread" );
	await field.press( "Enter" );
	await kept.getByRole( "button" , { name: "Done: Milk" } ).click();
	await expect( titles( kept ) ).toHaveText( [ "Milk" , "Bread" ] );
	await comeBack( owner );
	await isSent( owner );
	await owner.goto( "/todo" );
	const again = await appFrameOf( owner );
	await expect( titles( again ) ).toHaveText( [ "Milk" , "Bread" ] );
	await expect( again.getByRole( "button" , { name: "Done: Milk" } ) ).toHaveAttribute( "aria-pressed" , "true" );
});

test( "slides open without the host and take a title" , async ( { owner , host } ) => {
	const { frame , id } = await openDeck( owner , 3 );
	// Every picture was seen once.
	await expect.poll( () => frame.locator( ".slide-card img" ).evaluateAll( ( all ) => all.filter( ( one ) => one.naturalWidth > 0 ).length ) ).toBe( 3 );
	await isKept( owner , `/slides/video/${id}` );
	const kept = await openAway( owner , `${host.address}/slides/video/${id}` );
	await expect( kept.locator( ".slide-card" ) ).toHaveCount( 3 );
	await expect.poll( () => kept.locator( ".slide-card img" ).evaluateAll( ( all ) => all.filter( ( one ) => one.naturalWidth > 0 ).length ) ).toBe( 3 );
	await kept.evaluate( ( id ) => host.docs.set( "videos" , id , { title: "Renamed" } ) , id );
	await comeBack( owner );
	await isSent( owner );
	await owner.goto( "/slides" );
	expect( ( await dataOf( await appFrameOf( owner ) , id ) ).title ).toBe( "Renamed" );
});

test( "both apps open while the host is stopped" , async ( { owner , host } ) => {
	const { frame , id } = await openDeck( owner , 2 );
	await expect.poll( () => frame.locator( ".slide-card img" ).evaluateAll( ( all ) => all.filter( ( one ) => one.naturalWidth > 0 ).length ) ).toBe( 2 );
	await isKept( owner , `/slides/video/${id}` );
	const { frame: board } = await openBoard( owner , [ { title: "Milk" } ] );
	await expect( titles( board ) ).toHaveText( [ "Milk" ] );
	await isKept( owner , "/todo" );
	await host.halt();
	try {
		await owner.goto( `${host.address}/slides/video/${id}` );
		await expect( ( await keptFrameOf( owner ) ).locator( ".slide-card" ) ).toHaveCount( 2 );
		await owner.goto( `${host.address}/todo` );
		const kept = await keptFrameOf( owner );
		await expect( titles( kept ) ).toHaveText( [ "Milk" ] );
		const field = kept.getByRole( "textbox" , { name: "Add a card to To do" } );
		await field.fill( "Bread" );
		await field.press( "Enter" );
		await expect( titles( kept ) ).toHaveText( [ "Milk" , "Bread" ] );
	} finally {
		await host.relaunch();
	}
	await isSent( owner );
	await owner.goto( `${host.address}/todo` );
	await expect( titles( await appFrameOf( owner ) ) ).toHaveText( [ "Milk" , "Bread" ] );
});
