// A video that people share: what they see of each other, and what only some of them can do.
import { appFrameOf , dataOf , expect , exportAs , FOUND , mendCalls , message , openDeck , picks , refuseCalls , saved , test } from "./slides.js";
import { exported , leftOut , meeting , openFor , pagesIn , shareWith , together , used } from "./slides_share.js";

const press = ( page , ...keys ) => keys.reduce( ( before , key ) => before.then( () => page.keyboard.press( key ) ) , Promise.resolve() );

test( "two people pick slides at the same time, and the export has what both see" , async ( { owner , browser , host } ) => {
	test.slow();
	await meeting( { owner , browser , host } , "Alex" , async ( { page , other } ) => {
		const { mine , theirs , id , files } = await together( { owner , page , host , other } , 8 );
		await expect( theirs.locator( ".slide-card" ) ).toHaveCount( 8 );
		// Each pick is a change of one list in the doc, so neither one takes back the other.
		await Promise.all( [ picks( mine ).nth( 1 ).click() , picks( theirs ).nth( 3 ).click() ] );
		for ( const frame of [ mine , theirs ] ) await expect.poll( () => used( frame ) ).toBe( "x-x-xxxx" );
		await Promise.all( [ picks( mine ).nth( 5 ).click() , picks( theirs ).nth( 1 ).click() ] );
		for ( const frame of [ mine , theirs ] ) await expect.poll( () => used( frame ) ).toBe( "xxx-x-xx" );
		expect( await leftOut( mine , id , files ) ).toEqual( [ 4 , 6 ] );
		// Several at once, from both sides.
		await Promise.all( [ picks( mine ).nth( 7 ).click() , picks( theirs ).nth( 0 ).click().then( () => picks( theirs ).nth( 2 ).click() ) ] );
		for ( const frame of [ mine , theirs ] ) await expect.poll( () => used( frame ) ).toBe( "-x--x-x-" );
		await expect( theirs.locator( "#video-state-text" ) ).toHaveText( "Slides: 3 of 8" );

		await exportAs( mine , "pdf" );
		await expect( message( mine ) ).toContainText( "The PDF file is ready." , FOUND );
		await expect( message( theirs ) ).toContainText( "The PDF file is ready." , FOUND );
		const { exports , left_out } = await dataOf( theirs , id );
		expect( exports.pdf.pages ).toBe( 3 );
		expect( left_out.length ).toBe( 5 );
		// Both have the same file, and it has the slides that both picked.
		for ( const [ who , frame ] of [ [ owner , mine ] , [ page , theirs ] ] ) expect( pagesIn( ( await saved( who , frame.locator( "#video-files .file-save" ) ) ).contents ) ).toBe( 3 );
	});
});

test( "a crop of one shows for the other, and a crop that is being drawn is not changed" , async ( { owner , browser , host } ) => {
	await meeting( { owner , browser , host } , "Bo" , async ( { page , other } ) => {
		const { mine , theirs , id } = await together( { owner , page , host , other } , 3 );
		const shape = ( frame ) => frame.locator( ".slide-card .part" ).first().evaluate( ( part ) => part.clientWidth / part.clientHeight );
		expect( await shape( theirs ) ).toBeCloseTo( 16 / 9 , 1 );
		await mine.locator( "#video-crop" ).click();
		await mine.locator( "#crop-left" ).fill( "10" );
		await mine.locator( "#crop-width" ).fill( "50" );
		await mine.locator( "#crop-width" ).press( "Tab" );
		await expect.poll( () => shape( theirs ) ).toBeCloseTo( 320 / 360 , 1 );

		// The other one opens it too, and draws a box. What the first one saves meanwhile does not move it.
		await theirs.locator( "#video-crop" ).click();
		await expect( theirs.locator( "#crop-box" ) ).toBeVisible();
		await expect.poll( async () => ( await theirs.locator( "#crop-width" ).inputValue() ) ).toBe( "50" );
		const stage = await theirs.locator( "#crop-stage" ).boundingBox();
		const at = ( x , y ) => [ stage.x + stage.width * x , stage.y + stage.height * y ];
		await page.mouse.move( ...at( 0.8 , 0.8 ) );
		await page.mouse.down();
		await page.mouse.move( ...at( 0.95 , 0.95 ) , { steps: 4 } );
		await mine.locator( "#crop-top" ).fill( "30" );
		await mine.locator( "#crop-top" ).press( "Tab" );
		await expect.poll( async () => ( await dataOf( mine , id ) ).crop?.top ).toBeCloseTo( 0.3 , 2 );
		await page.waitForTimeout( 500 );
		expect( await theirs.locator( "#crop-box" ).evaluate( ( box ) => box.style.left ) ).toBe( "80%" );
		await page.mouse.up();
		// What was drawn is what is saved, and the first one sees it.
		await expect.poll( async () => ( await dataOf( mine , id ) ).crop?.left ).toBeCloseTo( 0.8 , 1 );
		await expect.poll( () => mine.locator( "#crop-left" ).inputValue() ).toBe( "80" );
	});
});

test( "a second export of a kind is not started, and the other person gets the file" , async ( { owner , browser , host } ) => {
	test.slow();
	await meeting( { owner , browser , host } , "Cy" , async ( { page , other } ) => {
		const { mine , theirs , id } = await together( { owner , page , host , other } , 60 );
		await exportAs( mine , "pdf" );
		await expect( theirs.locator( "#export-state" ) ).toBeVisible( FOUND );
		await expect( theirs.locator( "#export-text" ) ).toContainText( "Sam is making a PDF file" );
		// They see how far it is, cannot start another one or stop it, and cannot change the slides.
		await expect( theirs.locator( "#video-export" ) ).toBeDisabled();
		await expect( theirs.locator( "#export-cancel" ) ).toBeHidden();
		await expect( picks( theirs ).first() ).toBeDisabled();
		await expect( message( theirs ) ).toContainText( "The PDF file is ready." , FOUND );
		await expect( message( mine ) ).toContainText( "The PDF file is ready." , FOUND );
		await expect( theirs.locator( "#export-state" ) ).toBeHidden();
		await expect( picks( theirs ).first() ).toBeEnabled();
		const { runs , exports } = await dataOf( theirs , id );
		expect( runs?.pdf ).toBeUndefined();
		expect( exports.pdf.pages ).toBe( 60 );
		const there = await mine.evaluate( async ( id ) => ( await host.files.list( "videos" , id ) ).filter( ( { type } ) => type === "application/pdf" ).length , id );
		expect( there ).toBe( 1 );
		const { contents } = await saved( page , message( theirs ).getByRole( "button" , { name: "Save" } ) );
		expect( pagesIn( contents ) ).toBe( 60 );
		// A run of the lambda that does not hold the place in the doc is refused as long as somebody has it.
		const code = await theirs.evaluate( async ( id ) => {
			const now = new Date().toISOString().replace( /\.\d+Z$/ , "Z" );
			await host.docs.set( "videos" , id , { runs: { pdf: { id: "elsewhere" , by: "Sam" , who: host.me.id , at: now , beat: now , done: 0 , text: "waiting" } } } );
			const job = await host.start( "lambdas/export-slides" , { video: id , kind: "pdf" } , { docs: [ { collection: "videos" , ids: [ id ] , change: true } ] } );
			return host.result( job ).then( () => "started" , ( error ) => error.code );
		} , id );
		expect( code ).toBe( "running" );
	});
});

test( "two people who press Export at once start one export" , async ( { owner , browser , host } ) => {
	test.slow();
	await meeting( { owner , browser , host } , "Dee" , async ( { page , other } ) => {
		const { mine , theirs , id } = await together( { owner , page , host , other } , 30 );
		for ( const frame of [ mine , theirs ] ) {
			await frame.locator( "#video-export" ).click();
			await expect( frame.locator( "#export-count" ) ).toBeVisible();
		}
		const start = ( frame ) => frame.locator( "#export" ).getByRole( "button" , { name: "Export" , exact: true } ).click();
		await Promise.all( [ start( mine ) , start( theirs ) ] );
		for ( const frame of [ mine , theirs ] ) await expect( message( frame ) ).toContainText( "The PDF file is ready." , FOUND );
		const started = await Promise.all( [ mine , theirs ].map( ( frame ) => frame.evaluate( async ( id ) => ( await host.jobs( { doc: { collection: "videos" , id } } ) ).items.length , id ) ) );
		expect( started[ 0 ] + started[ 1 ] ).toBe( 1 );
		const { runs } = await dataOf( mine , id );
		expect( runs?.pdf ).toBeUndefined();
	});
});

test( "a run that died does not block the next one" , async ( { owner } ) => {
	test.slow();
	const { frame: first , id } = await openDeck( owner , 4 );
	let frame = first;
	const ago = ( seconds ) => new Date( Date.now() - seconds * 1000 ).toISOString().replace( /\.\d+Z$/ , "Z" );
	const make = ( seconds ) => frame.evaluate( ( [ id , at ] ) => host.docs.set( "videos" , id , { runs: { pdf: { id: "dead" , by: "Ghost" , at , beat: at , done: 0.4 , text: "writing" } } } ) , [ id , ago( seconds ) ] );
	// One that was dead long ago is not there.
	await make( 600 );
	await owner.reload();
	const again = await appFrameOf( owner );
	frame = again;
	await expect( again.locator( "#video-export" ) ).toBeEnabled();
	await expect( again.locator( "#export-state" ) ).toBeHidden();
	// One that is still alive shows, and the page lets go of it when its beat is too old.
	await make( 130 );
	await owner.reload();
	const later = await appFrameOf( owner );
	await expect( later.locator( "#export-state" ) ).toBeVisible();
	await expect( later.locator( "#export-text" ) ).toContainText( "Ghost is making a PDF file" );
	await expect( later.locator( "#video-export" ) ).toBeDisabled();
	await expect( later.locator( "#export-state" ) ).toBeHidden( { timeout: 40_000 } );
	await expect( message( later ) ).toContainText( "The PDF file was not made." );
	await exported( later );
	expect( ( await dataOf( later , id ) ).runs?.pdf ).toBeUndefined();
});

test( "somebody who only reads has nothing to change, and can save what is there" , async ( { owner , browser , host } ) => {
	test.slow();
	await meeting( { owner , browser , host } , "Eli" , async ( { page , other } ) => {
		const { mine , theirs , id , files } = await together( { owner , page , host , other } , 4 , {} , "read" );
		await expect( theirs.locator( ".slide-card" ) ).toHaveCount( 4 );
		await exported( mine );
		await expect( theirs.locator( "#video-files li" ) ).toHaveCount( 1 );
		for ( const name of [ "video-find" , "video-choose" , "video-export" , "video-crop" , "video-delete" ] ) await expect( theirs.locator( `#${name}` ) , name ).toBeHidden();
		await expect( theirs.locator( "#video-read-only" ) ).toBeVisible();
		for ( const field of await picks( theirs ).all() ) await expect( field ).toBeDisabled();
		expect( await used( theirs ) ).toBe( "xxxx" );
		// Nothing of what is changed can be reached by a key or an address either.
		await theirs.locator( "#video-title" ).focus();
		await press( page , "x" , "c" , "e" );
		await page.goto( `${host.address}/slides/video/${id}/crop` );
		const again = await appFrameOf( page );
		await expect( again.locator( "#crop" ) ).toBeHidden();
		await expect( again.locator( "#video-slides" ) ).toBeVisible();
		await again.locator( ".slide-open" ).nth( 1 ).click();
		await expect( again.locator( "#slide-pick" ) ).toBeDisabled();
		await press( page , "x" );
		await expect( again.locator( "#slide-pick" ) ).toBeChecked();
		expect( ( await dataOf( mine , id ) ).left_out ?? [] ).toEqual( [] );
		const { name , contents } = await saved( page , again.locator( "#slide-save" ) );
		expect( name ).toBe( "A lecture 2.jpg" );
		expect( contents.subarray( 0 , 2 ).toString( "hex" ) ).toBe( "ffd8" );
		await again.locator( "#slide-back" ).click();
		const pdf = await saved( page , again.locator( "#video-files .file-save" ) );
		expect( [ pdf.name , pagesIn( pdf.contents ) ] ).toEqual( [ "A lecture.pdf" , 4 ] );
		// The host refuses what the page does not offer.
		const code = await again.evaluate( ( [ id , file ] ) => host.docs.addToList( "videos" , id , "left_out" , [ file ] ).then( () => "" , ( error ) => error.code ) , [ id , files[ 0 ] ] );
		expect( code ).toBe( "read_only" );

		// With the right to change it is all there when the page is opened again. The host does not
		// tell a page that its right changed.
		await shareWith( owner , mine , id , other , "change" , false );
		await page.reload();
		const changing = await appFrameOf( page );
		await expect( changing.locator( "#video-export" ) ).toBeVisible();
		await expect( picks( changing ).first() ).toBeEnabled();
		await expect( changing.locator( "#video-read-only" ) ).toBeHidden();
	});
});

test( "a video as it was written before is opened, shared and used by somebody else" , async ( { owner , browser , host } ) => {
	test.slow();
	await meeting( { owner , browser , host } , "Fay" , async ( { page , other } ) => {
		// No field that is new: the slides, the crop, what is left out and a file of an export.
		const crop = { left: 0 , top: 0 , width: 0.5 , height: 1 };
		const { frame , id , files } = await openDeck( owner , 5 , { crop , crop_suggested: crop , length: 300 } );
		const made = { pages: 4 , size: "picture" , made_at: "2026-12-24T22:47:00Z" };
		await frame.evaluate( async ( [ id , made , left ] ) => {
			const { id: file } = await host.files.put( "videos" , id , new Blob( [ "%PDF-1.4 /Type /Page /Type /Page" ] ) , { name: "A lecture.pdf" } );
			await host.docs.set( "videos" , id , { left_out: [ left ] , exports: { pdf: { file , ...made } } } );
		} , [ id , made , files[ 2 ] ] );
		expect( ( await dataOf( frame , id ) ).runs ).toBeUndefined();
		await owner.reload();
		const mine = await appFrameOf( owner );
		await expect( mine.locator( ".slide-card" ) ).toHaveCount( 5 );
		expect( await used( mine ) ).toBe( "xx-xx" );
		await expect( mine.locator( "#video-files li" ) ).toHaveCount( 1 );
		await expect( mine.locator( "#video-export" ) ).toBeEnabled();
		// Before it is shared, nobody else has it.
		const alone = await openFor( page , host , id );
		await expect( alone.locator( "#video-missing" ) ).toBeVisible();
		expect( await shareWith( owner , mine , id , other ) ).toBe( "" );
		const theirs = await openFor( page , host , id );
		await expect( theirs.locator( ".slide-card" ) ).toHaveCount( 5 );
		expect( await used( theirs ) ).toBe( "xx-xx" );
		await expect.poll( () => theirs.locator( ".slide-card img" ).first().evaluate( ( picture ) => picture.naturalWidth ) ).toBe( 640 );
		await expect( theirs.locator( "#video-files li" ) ).toHaveCount( 1 );
		const { contents } = await saved( page , theirs.locator( "#video-files .file-save" ) );
		expect( contents.toString().startsWith( "%PDF" ) ).toBe( true );
		await expect( theirs.locator( "#video-share" ) ).toBeVisible();
		await expect( mine.locator( "#video-here" ) ).toBeVisible();
		await expect( mine.locator( "#video-here" ) ).toContainText( "F" );

		// The one who got it changes it, and the owner sees that.
		await picks( theirs ).nth( 2 ).click();
		await expect.poll( () => used( mine ) ).toBe( "xxxxx" );
		await expect.poll( async () => ( await dataOf( mine , id ) ).left_out ).toEqual( [] );
		expect( ( await dataOf( mine , id ) ).crop ).toEqual( crop );
		await exported( theirs , "pptx" );
		await expect( message( mine ) ).toContainText( "The PowerPoint file is ready." , FOUND );
		await expect( mine.locator( "#video-files li" ) ).toHaveCount( 2 );
	});
});

test( "a share that was cut halfway is finished by the next press" , async ( { owner , browser , host } ) => {
	await meeting( { owner , browser , host } , "Gus" , async ( { page , other } ) => {
		const { frame , id } = await openDeck( owner , 3 );
		// The list of people is made, and the video is not put under it.
		await refuseCalls( owner , "^docs\\.(put|batch)$" );
		expect( await shareWith( owner , frame , id , other ) ).not.toBe( "" );
		await mendCalls( owner );
		const alone = await openFor( page , host , id );
		await expect( alone.locator( "#video-missing" ) ).toBeVisible();
		expect( await shareWith( owner , frame , id , other , "change" , false ) ).toBe( "" );
		const theirs = await openFor( page , host , id );
		await expect( theirs.locator( ".slide-card" ) ).toHaveCount( 3 );
		const { members } = await frame.evaluate( ( id ) => host.docs.access( "videos" , id ) , id );
		expect( members.length ).toBe( 2 );
	});
});

test( "the owner shares with the button, and sees who is there" , async ( { owner , browser , host } ) => {
	await meeting( { owner , browser , host } , "Hal" , async ( { page } ) => {
		const { frame } = await openDeck( owner , 3 );
		await frame.locator( "#video-share button" ).click();
		const panel = owner.locator( "#sharing" );
		await panel.locator( "host-people input" ).fill( "hal" );
		await panel.locator( ".host-people-one" , { hasText: "Hal" } ).click();
		await panel.locator( ".btn-primary" ).click();
		// The first time that the app gives a video away, the shell asks.
		await owner.locator( "#ask-yes" ).click( { timeout: 5000 } ).catch( () => {} );
		await expect( panel.locator( ".shell-row" ) ).toHaveCount( 2 , FOUND );
		await owner.keyboard.press( "Escape" );
		await expect( frame.locator( "#video-share .host-face" ).first() ).toHaveText( "H" );
		const id = await frame.evaluate( () => host.view.split( "/" )[ 2 ] );
		const theirs = await openFor( page , host , id );
		await expect( theirs.locator( ".slide-card" ) ).toHaveCount( 3 );
		await expect( frame.locator( "#video-here" ) ).toContainText( "H" );
		// When the other one goes away, the faces go too.
		await page.goto( "about:blank" );
		await expect( frame.locator( "#video-here" ) ).toBeHidden( { timeout: 40_000 } );
	});
});
