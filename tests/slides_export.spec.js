// What becomes of the slides once they are found: which are used, what part of them is shown, and
// the files that are made of them.
import { appFrameOf , dataOf , expect , exportAs , exportBoth , FOUND , mendCalls , message , openDeck , picks , refuseCalls , saved , test } from "./slides.js";

const used = ( frame ) => picks( frame ).evaluateAll( ( fields ) => fields.map( ( field ) => field.checked ? "x" : "-" ).join( "" ) );
const state = ( frame ) => frame.locator( "#video-state-text" );
const undo = ( page ) => page.keyboard.press( "ControlOrMeta+z" );

test( "slides are left out and taken back, one by one and several at once" , async ( { owner } ) => {
	const { frame , id , files } = await openDeck( owner );
	await picks( frame ).nth( 1 ).click();
	await expect( state( frame ) ).toHaveText( "Slides: 5 of 6" );
	await picks( frame ).nth( 4 ).click( { modifiers: [ "Shift" ] } );
	expect( await used( frame ) ).toBe( "x----x" );
	await expect.poll( async () => ( await dataOf( frame , id ) ).left_out ).toEqual( files.slice( 1 , 5 ) );
	// The text of a check box does the same.
	await picks( frame ).nth( 2 ).click();
	await frame.locator( ".slide-time" ).nth( 3 ).click( { modifiers: [ "Shift" ] } );
	expect( await used( frame ) ).toBe( "x-xx-x" );
	// The browser asks before it leaves a page that is still saving, and a test is not asked.
	await expect.poll( async () => ( await dataOf( frame , id ) ).left_out.length ).toBe( 2 );
	await owner.reload();
	const again = await appFrameOf( owner );
	await expect.poll( () => used( again ) ).toBe( "x-xx-x" );
	// In one slide too.
	await again.locator( ".slide-open" ).nth( 1 ).click();
	await expect( again.locator( "#slide-pick" ) ).not.toBeChecked();
	await again.locator( "#slide-pick" ).click();
	await again.locator( "#slide-back" ).click();
	expect( await used( again ) ).toBe( "xxxx-x" );
	await undo( owner );
	await expect.poll( async () => ( await dataOf( again , id ) ).left_out.length ).toBe( 2 );
});

test( "undo takes back what was picked without loading the page again" , async ( { owner } ) => {
	const { frame } = await openDeck( owner );
	await frame.evaluate( () => { window.isSame = true; } );
	await picks( frame ).nth( 0 ).click();
	await picks( frame ).nth( 2 ).click( { modifiers: [ "Shift" ] } );
	expect( await used( frame ) ).toBe( "---xxx" );
	await undo( owner );
	await expect.poll( () => used( frame ) ).toBe( "-xxxxx" );
	await undo( owner );
	await expect.poll( () => used( frame ) ).toBe( "xxxxxx" );
	await owner.keyboard.press( "ControlOrMeta+Shift+z" );
	await expect.poll( () => used( frame ) ).toBe( "-xxxxx" );
	expect( await frame.evaluate( () => window.isSame ) ).toBe( true );
});

test( "a pick that was not saved says so and goes back" , async ( { owner } ) => {
	const { frame } = await openDeck( owner );
	await refuseCalls( owner , "^docs\\.(put|batch)$" );
	await picks( frame ).nth( 1 ).click();
	await expect( message( frame ) ).toContainText( "The change was not saved." );
	await expect.poll( () => used( frame ) ).toBe( "xxxxxx" );
	await mendCalls( owner );
	await picks( frame ).nth( 1 ).click();
	await expect( state( frame ) ).toHaveText( "Slides: 5 of 6" );
});

const cropOf = async ( frame , id ) => ( await dataOf( frame , id ) ).crop ?? null;

test( "a crop is drawn, moved, resized, typed in and taken back" , async ( { owner } ) => {
	const { frame , id } = await openDeck( owner , 3 , { crop_suggested: { left: 0 , top: 0 , width: 0.5 , height: 1 } } );
	await frame.locator( "#video-crop" ).click();
	await expect( frame.locator( "#crop-box" ) ).toBeVisible();
	const stage = await frame.locator( "#crop-stage" ).boundingBox();
	const at = ( x , y ) => [ stage.x + stage.width * x , stage.y + stage.height * y ];
	const drag = async ( from , to ) => {
		await owner.mouse.move( ...at( ...from ) );
		await owner.mouse.down();
		await owner.mouse.move( ...at( ...to ) , { steps: 4 } );
		await owner.mouse.up();
	};
	const near = ( left , top , width , height ) => expect.poll( async () => {
		const crop = await cropOf( frame , id );
		return crop && Object.entries( { left , top , width , height } ).every( ( [ name , value ] ) => Math.abs( crop[ name ] - value ) < 0.01 );
	} , { message: `${left} ${top} ${width} ${height}` } ).toBe( true );

	await drag( [ 0.7 , 0.8 ] , [ 0.2 , 0.3 ] );
	await near( 0.2 , 0.3 , 0.5 , 0.5 );
	await drag( [ 0.4 , 0.5 ] , [ 0.5 , 0.45 ] );
	await near( 0.3 , 0.25 , 0.5 , 0.5 );
	// Against the border it stops.
	await drag( [ 0.5 , 0.5 ] , [ 0.99 , 0.5 ] );
	await near( 0.5 , 0.25 , 0.5 , 0.5 );
	await drag( [ 0.5 , 0.25 ] , [ 0.4 , 0.1 ] );
	await near( 0.4 , 0.1 , 0.6 , 0.65 );
	// A press alone changes nothing.
	await owner.mouse.click( ...at( 0.1 , 0.9 ) );
	await near( 0.4 , 0.1 , 0.6 , 0.65 );

	await frame.locator( "#crop-left" ).fill( "10" );
	await frame.locator( "#crop-width" ).fill( "95" );
	await frame.locator( "#crop-width" ).press( "Tab" );
	// It is cut to what there is room for.
	await expect( frame.locator( "#crop-width" ) ).toHaveValue( "90" );
	await near( 0.1 , 0.1 , 0.9 , 0.65 );

	await frame.locator( "#crop-suggested" ).click();
	await near( 0 , 0 , 0.5 , 1 );
	// What changes the same field within two seconds is one step.
	await owner.waitForTimeout( 2100 );
	await frame.locator( "#crop-whole" ).click();
	await expect.poll( () => cropOf( frame , id ) ).toBeNull();
	await undo( owner );
	await near( 0 , 0 , 0.5 , 1 );
	await expect( frame.locator( "#crop-width" ) ).toHaveValue( "50" );
	await expect( frame.locator( "#crop-whole" ) ).toBeVisible();
});

test( "the page and a saved picture show only the crop" , async ( { owner } ) => {
	const { frame } = await openDeck( owner , 3 , { crop: { left: 0.5 , top: 0 , width: 0.5 , height: 1 } } );
	const shape = ( selector ) => frame.locator( selector ).first().evaluate( ( part ) => part.clientWidth / part.clientHeight );
	expect( await shape( ".slide-card .part" ) ).toBeCloseTo( 320 / 360 , 1 );
	await frame.locator( ".slide-open" ).first().click();
	await expect.poll( () => frame.locator( "#slide-picture" ).evaluate( ( picture ) => picture.naturalWidth ) ).toBe( 640 );
	expect( await shape( "#slide-part" ) ).toBeCloseTo( 320 / 360 , 1 );
	const { name , contents } = await saved( owner , frame.locator( "#slide-save" ) );
	expect( name ).toBe( "A lecture 1.jpg" );
	const [ width , height , red , , blue ] = await frame.evaluate( async ( text ) => {
		const picture = await createImageBitmap( new Blob( [ Uint8Array.from( atob( text ) , ( letter ) => letter.charCodeAt( 0 ) ) ] ) );
		const canvas = Object.assign( document.createElement( "canvas" ) , { width: picture.width , height: picture.height } );
		canvas.getContext( "2d" ).drawImage( picture , 0 , 0 );
		return [ picture.width , picture.height , ...canvas.getContext( "2d" ).getImageData( 5 , 5 , 1 , 1 ).data ];
	} , contents.toString( "base64" ) );
	expect( [ width , height ] ).toEqual( [ 320 , 360 ] );
	expect( blue ).toBeGreaterThan( red + 100 );
});

test( "40 slides, 3 left out and a crop become files of 37 pages" , async ( { owner } ) => {
	test.slow();
	await exportBoth( owner );
});

test( "nothing changes during an export, and it is found again after a reload" , async ( { owner , browserName } ) => {
	const { frame , id } = await openDeck( owner , 30 );
	await exportAs( frame , "pdf" );
	// A click does not give a button the focus in Safari, so there is none to pass on.
	if ( browserName !== "webkit" ) await expect( frame.locator( "#export-cancel" ) ).toBeFocused();
	await expect( picks( frame ).first() ).toBeDisabled();
	// The page says so a moment before the host knows of it.
	await expect.poll( () => frame.evaluate( async ( id ) => ( await host.jobs( { doc: { collection: "videos" , id } , limit: 1 } ) ).items.length , id ) ).toBe( 1 );
	await owner.reload();
	const again = await appFrameOf( owner );
	await expect( again.locator( "#video-files li" ) ).toHaveCount( 1 , FOUND );
	await expect( picks( again ).first() ).toBeEnabled();
	await expect( again.locator( "#export-state" ) ).toBeHidden();
});

test( "an export is cancelled, and one with no slides does not start" , async ( { owner } ) => {
	// So many that it still runs when the button is pressed.
	const { frame , id } = await openDeck( owner , 90 );
	await exportAs( frame , "pptx" );
	await frame.locator( "#export-cancel" ).click();
	await expect( frame.locator( "#export-state" ) ).toBeHidden( FOUND );
	await expect( frame.locator( "#export-failed" ) ).toBeHidden();
	expect( ( await dataOf( frame , id ) ).exports ).toBeUndefined();
	await picks( frame ).first().click();
	await picks( frame ).last().click( { modifiers: [ "Shift" ] } );
	await frame.locator( "#video-export" ).click();
	await expect( message( frame ) ).toContainText( "Every slide is left out" );
});

test( "everything works with the keyboard alone" , async ( { owner , browserName } ) => {
	test.skip( browserName === "webkit" , "Tab leaves out buttons there, unless a setting of Safari says otherwise" );
	const { frame , id , files } = await openDeck( owner , 5 );
	const press = ( ...keys ) => keys.reduce( ( before , key ) => before.then( () => owner.keyboard.press( key ) ) , Promise.resolve() );
	const tabTo = async ( selector ) => {
		for ( let left = 40; left > 0; left-- ) {
			if ( await frame.evaluate( ( selector ) => document.activeElement.matches( selector ) , selector ) ) return;
			await owner.keyboard.press( "Tab" );
		}
		throw new Error( `Tab does not reach ${selector}.` );
	};
	await frame.locator( "#video-title" ).focus();
	await tabTo( ".slide-card:nth-child(2) input" );
	await press( "Space" );
	await tabTo( ".slide-card:nth-child(4) input" );
	await press( "Shift+Space" );
	await expect.poll( () => used( frame ) ).toBe( "x---x" );

	await tabTo( ".slide-card:nth-child(5) .slide-open" );
	await press( "Enter" );
	await expect( frame.locator( "#slide-title" ) ).toContainText( "Slide 5," );
	await press( "ArrowLeft" );
	await expect( frame.locator( "#slide-title" ) ).toContainText( "Slide 4," );
	await press( "x" );
	await expect( frame.locator( "#slide-pick" ) ).toBeChecked();
	await frame.locator( "#slide-back" ).press( "Enter" );
	// It goes on at the slide that was open.
	await expect( frame.locator( ".slide-card:nth-child(4) .slide-open" ) ).toBeFocused();
	await expect.poll( async () => ( await dataOf( frame , id ) ).left_out ).toEqual( files.slice( 1 , 3 ) );

	await press( "c" );
	await expect( frame.locator( "#crop h1" ) ).toBeFocused();
	await tabTo( "#crop-box" );
	await press( "Shift+ArrowLeft" , "Shift+ArrowLeft" , "Shift+ArrowUp" , "ArrowRight" );
	await expect.poll( () => cropOf( frame , id ) ).toEqual( { left: 0.01 , top: 0 , width: 0.98 , height: 0.99 } );
	await frame.locator( "#crop-back" ).press( "Enter" );
	await expect( frame.locator( "#video-crop" ) ).toBeFocused();

	await press( "e" );
	await expect( frame.locator( "#export-count" ) ).toHaveText( "Slides: 3 of 5" );
	await tabTo( "#export [data-close=yes]" );
	await press( "Enter" );
	await expect( message( frame ) ).toContainText( "The PDF file is ready." , FOUND );
	await undo( owner );
	await undo( owner );
	await expect.poll( () => cropOf( frame , id ) ).not.toEqual( { left: 0.01 , top: 0 , width: 0.98 , height: 0.99 } );
});
