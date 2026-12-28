// Videos that come from a link, and slides that go out to a public site.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream , statSync } from "node:fs";
import { mkdir , readFile , writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { appFrameOf , barriersIn , dataOf , expect , expectSlides , FOUND , lecture , message , openDeck , openSlides , SIZES , test } from "./slides.js";

test.use( { isAlone: "slides outside" } );

const SERVER = path.join( import.meta.dirname , "../../ProjectLambda/target/sites/debug/sites" );
const TITLE = "A lecture";
const body = ( page ) => page.locator( "#manage-body" );
const notices = ( page ) => page.evaluate( async () => ( await Transport.send( "notices.list" ) ).items );

// webOf serves the lecture, a page that shows it, and a page with nothing.
async function webOf( file ) {
	const { size } = statSync( file );
	const server = createServer( ( request , answer ) => {
		if ( request.url === "/lecture.mp4" ) {
			answer.writeHead( 200 , { "Content-Type": "video/mp4" , "Content-Length": size } );
			return request.method === "HEAD" ? answer.end() : createReadStream( file ).pipe( answer );
		}
		answer.setHeader( "Content-Type" , "text/html" );
		answer.end( request.url === "/week" ? `<!doctype html><title>${TITLE}</title><video src="/lecture.mp4"></video>` : "<!doctype html><title>News</title><p>Nothing." );
	});
	server.listen( 0 , "127.0.0.1" );
	await once( server , "listening" );
	return { address: `http://127.0.0.1:${server.address().port}` , stop: () => { server.closeAllConnections(); server.close(); } };
}

async function fetchFrom( frame , address ) {
	await frame.locator( "#link-address" ).fill( address );
	await frame.locator( "#link button" ).click();
}

test( "a page with a video becomes slides while everything is closed, and the person hears of it" , async ( { owner } ) => {
	test.slow();
	const web = await webOf( lecture().file );
	try {
		let frame = await openSlides( owner );
		await frame.locator( "#named-pick" ).check();
		await fetchFrom( frame , `${web.address}/week` );
		const row = frame.locator( ".row-button" );
		await expect( row ).toHaveCount( 1 );
		await expect( row.locator( ".row-state" ) ).toHaveText( /%$/ , FOUND );
		await owner.goto( "/_host/account" );
		await expect.poll( async () => ( await notices( owner ) ).length , { timeout: 120_000 } ).toBe( 1 );
		const [ notice ] = await notices( owner );
		expect( JSON.stringify( notice ) ).toContain( "The slides of a video are ready" );
		expect( JSON.stringify( notice ) ).toContain( TITLE );
		await owner.goto( "/slides" );
		frame = await appFrameOf( owner );
		// What was picked for the newest video goes on.
		await expect( frame.locator( "#named-pick" ) ).toBeChecked();
		await frame.locator( ".row-button" , { hasText: TITLE } ).click();
		await expectSlides( frame );
		const id = await frame.evaluate( () => host.view.split( "/" )[ 2 ] );
		const data = await dataOf( frame , id );
		expect( data ).toMatchObject( { link: `${web.address}/week` , named: true } );
		expect( data.runs ?? {} ).toEqual( {} );
	} finally {
		web.stop();
	}
});

test( "links that lead to no video" , async ( { owner } ) => {
	test.slow();
	const web = await webOf( lecture().file );
	try {
		const frame = await openSlides( owner );
		await fetchFrom( frame , "file:///etc/passwd" );
		await expect( message( frame ) ).toContainText( "That is not the address of a video or a page." );
		await expect( frame.locator( "#link-address" ) ).toHaveValue( "file:///etc/passwd" );
		await fetchFrom( frame , `${web.address}/news` );
		await expect( frame.locator( ".row-state" ) ).toHaveText( "The video was not fetched" , FOUND );
		await frame.locator( ".row-button" ).click();
		await expect( frame.locator( "#video-failed" ) ).toHaveText( "There is no video at this address." );
		await expect( frame.locator( "#video-find" ) ).toHaveText( "Fetch the video" );
		// Without the tick nothing of it is in the notification.
		const told = JSON.stringify( ( await notices( owner ) )[ 0 ] );
		expect( told ).toContain( "The slides of a video were not found" );
		expect( told ).not.toContain( web.address );
		// The place in the doc is free again, so another try can begin.
		await frame.locator( "#video-find" ).click();
		await expect( frame.locator( "#video-failed" ) ).toBeHidden();
		await expect( frame.locator( "#video-failed" ) ).toBeVisible( FOUND );
	} finally {
		web.stop();
	}
});

// published gives the page of an app with a site that the owner allowed, and the server of the site.
async function published( owner , host ) {
	const probe = createServer().listen( 0 , "127.0.0.1" );
	await once( probe , "listening" );
	const { port } = probe.address();
	probe.close();
	const address = `http://localhost:${port}`;
	const file = path.join( host.folder , "published.yaml" );
	const text = await readFile( path.join( import.meta.dirname , "../setup/slides.yaml" ) , "utf8" );
	await writeFile( file , `${text.replace( "name: Slides" , "name: Published" ).replace( "slug: slides" , "slug: published" )}\nsites:\n  slides:\n    address: ${address}\n    published_by: [apps/lambdas/publish-slides]\n` );
	await host.command( "add-app" , file );
	await owner.goto( "/_host/sites" );
	await body( owner ).locator( ".shell-row" , { hasText: "Published" } ).getByRole( "button" , { name: "Look at it" } ).click();
	await body( owner ).getByRole( "button" , { name: "Allow" , exact: true } ).click();
	await expect( body( owner ) ).toContainText( "Nothing is published yet." );
	const live = path.join( host.folder , "data/sites/live" );
	await mkdir( live , { recursive: true } );
	const server = spawn( SERVER , [ "serve" , live , "127.0.0.1" , String( port ) , "100000000" , "1000000" ] , { stdio: [ "ignore" , "pipe" , "inherit" ] } );
	await once( server.stdout , "data" );
	return { address , server };
}

const at = ( page ) => page.evaluate( () => document.activeElement.id );

test( "slides on a public site, also while the host is stopped" , async ( { owner , host , browser } , info ) => {
	test.slow();
	const { address , server } = await published( owner , host );
	try {
		await owner.goto( "/published" );
		let frame = await appFrameOf( owner );
		const id = await frame.evaluate( async () => {
			const { id } = await host.docs.create( "videos" , { title: "Week <1>" } );
			const slides = [];
			for ( let at = 0; at < 4; at++ ) {
				const canvas = Object.assign( document.createElement( "canvas" ) , { width: 1280 , height: 720 } );
				const draw = canvas.getContext( "2d" );
				draw.fillStyle = [ "#205080" , "#802020" , "#208040" , "#606060" ][ at ];
				draw.fillRect( 0 , 0 , 1280 , 720 );
				const blob = await new Promise( ( resolve ) => { canvas.toBlob( resolve , "image/jpeg" ); } );
				slides.push( { at: at * 60 , file: ( await host.files.put( "videos" , id , blob , { name: `${at}.jpg` , copies: {} } ) ).id , width: 1280 , height: 720 } );
			}
			await host.docs.set( "videos" , id , { file: slides[ 0 ].file , slides , left_out: [ slides[ 3 ].file ] } );
			return id;
		});
		await owner.goto( `/published/video/${id}` );
		frame = await appFrameOf( owner );
		await frame.locator( "#video-publish" ).click();
		await expect( frame.locator( "#publish" ) ).toContainText( "Everybody who has the address can see them" );
		await frame.locator( "#publish" ).getByRole( "button" , { name: "Publish" , exact: true } ).click();
		// If the slides are only for devices, the host asks for itself.
		if ( process.env.TEST_LEVEL !== "convenient" ) {
			await expect( owner.locator( "#ask" ) ).toContainText( address );
			await owner.locator( "#ask-yes" ).click();
		}
		await expect( frame.locator( "#site-address" ) ).toBeVisible( FOUND );
		const place = await frame.locator( "#site-address" ).getAttribute( "href" );
		expect( place ).toMatch( new RegExp( `^${address}/s/[\\w-]{22}/$` ) );

		await host.halt();
		const context = await browser.newContext();
		try {
			const page = await context.newPage();
			await expect.poll( async () => ( await page.goto( place ) ).status() ).toBe( 200 );
			const wrong = [];
			page.on( "console" , ( said ) => { if ( said.type() === "error" ) wrong.push( `${said.text()} ${said.location().url}` ); } );
			await page.reload();
			await expect( page ).toHaveTitle( "Week <1>" );
			await expect( page.locator( "figure" ) ).toHaveCount( 3 );
			// With the keyboard alone.
			for ( const [ key , wanted ] of [ [ "ArrowDown" , "1" ] , [ "ArrowRight" , "2" ] , [ "End" , "3" ] , [ "ArrowDown" , "3" ] , [ "PageUp" , "2" ] , [ "Home" , "1" ] , [ "Space" , "2" ] , [ "Shift+Space" , "1" ] ] ) {
				await page.keyboard.press( key );
				expect( await at( page ) , key ).toBe( wanted );
			}
			await page.keyboard.press( "Tab" );
			await page.keyboard.press( "Enter" );
			await expect( page ).toHaveURL( `${place}#2` );
			for ( const [ name , { touch: _ , ...viewport } ] of Object.entries( SIZES ) ) {
				await page.setViewportSize( viewport );
				for ( const colorScheme of [ "light" , "dark" ] ) for ( const contrast of [ "no-preference" , "more" ] ) {
					await page.emulateMedia( { colorScheme , contrast } );
					const said = `${name}, ${colorScheme}, ${contrast}`;
					await page.evaluate( () => scrollTo( 0 , 0 ) );
					expect.soft( await page.evaluate( () => document.documentElement.scrollWidth - innerWidth ) , said ).toBeLessThanOrEqual( 0 );
					expect.soft( await barriersIn( page.mainFrame() ) , said ).toEqual( [] );
					await page.screenshot( { path: info.outputPath( `${said}.png` ) } );
				}
			}
			for ( const picture of await page.locator( "img" ).all() ) {
				await picture.scrollIntoViewIfNeeded();
				await expect.poll( () => picture.evaluate( ( shown ) => shown.naturalWidth ) ).toBe( 1280 );
			}
			expect( wrong ).toEqual( [] );

			await host.relaunch();
			await owner.goto( `/published/video/${id}` );
			frame = await appFrameOf( owner );
			await frame.locator( "#site-down" ).click();
			await expect( frame.locator( "#video-site" ) ).toBeHidden( FOUND );
			await expect( message( frame ) ).toContainText( "The slides are not public any more." );
			await expect.poll( async () => ( await page.goto( place ) ).status() ).toBe( 404 );
		} finally {
			await context.close();
		}
	} finally {
		server.kill();
	}
});

test( "an app without a site says so" , async ( { owner } ) => {
	const { frame } = await openDeck( owner , 2 );
	await frame.locator( "#video-publish" ).click();
	await frame.locator( "#publish" ).getByRole( "button" , { name: "Publish" , exact: true } ).click();
	await expect( frame.locator( "#outside-failed" ).or( message( frame ) ).first() ).toContainText( "has not allowed a public address" , FOUND );
	// The owner has not set Google up here either.
	await expect( frame.locator( ".file-send:visible" ) ).toHaveCount( 0 );
});
