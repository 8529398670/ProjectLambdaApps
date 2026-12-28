// Videos, each a doc with its file and the slides that were found in it. The list is the view "/",
// a video is "/video/<id>", one of its slides "/video/<id>/<number>", and the part that all of them
// show is chosen in "/video/<id>/crop".
import { cropOf , cut , shapeOf , showPart , stageOf } from "./crop.js";

const byId = ( id ) => document.getElementById( id );
const FIND = "lambdas/find-slides";
const EXPORT = "lambdas/export-slides";
const FROM_LINK = "lambdas/from-link";
const GOOGLE = "lambdas/to-google";
const PUBLISH = "lambdas/publish-slides";
const KINDS = [ "pdf" , "pptx" ];
const page = byId( "page" );
const message = byId( "message" );

// Any page or lambda can write a doc, so a field can be missing or have another type.
const linkOf = ( video ) => typeof video.data.link === "string" ? video.data.link : "";
const titleOf = ( video ) => String( video.data.title ?? "" ).trim() || linkOf( video ) || host.text( "list.untitled" );
const fileOf = ( video ) => typeof video.data.file === "string" ? video.data.file : "";
const slidesOf = ( video ) => Array.isArray( video.data.slides ) ? video.data.slides.filter( ( slide ) => typeof slide?.file === "string" ) : null;
const leftOutOf = ( video ) => new Set( Array.isArray( video.data.left_out ) ? video.data.left_out : [] );
// An address from a doc is only a link if it is one of the web.
const webOf = ( address ) => typeof address === "string" && /^https?:\/\//.test( address ) ? address : "";
const exportOf = ( video , kind ) => typeof video.data.exports?.[ kind ]?.file === "string" ? video.data.exports[ kind ] : null;

// Who may change a video: somebody who has it alone, or with the right to change. A video that was
// shared to be read, or to add to, is only looked at.
const canChange = ( video ) => host.me.role !== "viewer" && ( !video.can || video.can === "change" );

// What runs on a video is in its doc, so that everybody who has it sees that, and only one run of a
// kind goes on. A run writes its beat now and then. One that has not for two and a half minutes is dead, and
// somebody can take its place. One that has not begun yet may wait for its turn for longer.
const RUN_ALIVE = 150_000;
const RUN_QUEUED = 300_000;
const runsOf = ( video ) => video.data.runs && typeof video.data.runs === "object" && !Array.isArray( video.data.runs ) ? video.data.runs : {};
const runOf = ( video , kind ) => typeof runsOf( video )[ kind ]?.id === "string" ? runsOf( video )[ kind ] : null;
const isLive = ( run ) => Boolean( run ) && Math.abs( Date.now() - Date.parse( run.beat ) ) < ( run.text === "waiting" ? RUN_QUEUED : RUN_ALIVE );
// The run that somebody else started and that goes on, as its kind and what the doc says of it.
const exportingOf = ( video ) => KINDS.map( ( kind ) => ( { kind , run: runOf( video , kind ) } ) ).find( ( { run } ) => isLive( run ) ) ?? null;
const timeNow = () => new Date().toISOString().replace( /\.\d+Z$/ , "Z" );

// The host only says in which second a doc was made, and many videos can come at once.
const addedAt = ( video ) => Date.parse( video.data.added_at ) || Date.parse( video.created_at );

function timeOf( slide ) {
	const seconds = Math.max( 0 , Math.floor( Number( slide.at ) || 0 ) );
	const [ hours , minutes , rest ] = [ Math.floor( seconds / 3600 ) , Math.floor( seconds / 60 ) % 60 , seconds % 60 ];
	return [ ...hours ? [ hours , String( minutes ).padStart( 2 , "0" ) ] : [ minutes ] , String( rest ).padStart( 2 , "0" ) ].join( ":" );
}

// countOf says how many slides are used, and of how many if some are left out.
function countOf( video ) {
	const [ slides , leftOut ] = [ slidesOf( video ) , leftOutOf( video ) ];
	const used = slides.filter( ( { file } ) => !leftOut.has( file ) ).length;
	return used === slides.length ? host.text( "state.slides" , { slides: used } ) : host.text( "state.slides_of" , { slides: used , all: slides.length } );
}

// Messages

// The name of the text that was shown last.
let told = "";

function tell( name , { button , run , values } = {} ) {
	told = name;
	message.show( host.text( name , values ) , run ? { button: host.text( button ) , run } : {} );
}

const tellAgain = ( name , run ) => tell( name , { button: "message.try_again" , run } );

// Saving

let changes = 0;
let queue = Promise.resolve( true );

// save writes a change that the page shows already, one after the other. It gives whether that
// worked. If not, the page shows again what the host has.
async function save( write , failed = "message.not_changed" , run = null ) {
	// Its Undo would take back this change and not that one.
	if ( told === "message.deleted" ) message.close();
	changes++;
	const done = queue.then( write ).then( () => true , () => false );
	queue = done;
	if ( await done ) return true;
	tell( failed , { button: "message.try_again" , run } );
	show();
	return false;
}

// What happens to each video now

// By the ID of a video: how much of it this page has sent, and how its two kinds of jobs are, with
// state, done, text and error.
const uploads = new Map();
const finds = new Map();
const exports = new Map();
const watched = new Set();
// The last search in each video that is over and whose slides were read. One can be over and the
// slides not there, such as after an undo.
const known = new Map();
// The runs that this page put into the docs, by video.
const ownRuns = new Map();

// Nothing else may change a video while its slides are exported, whoever does that.
const isBusy = ( id ) => exports.has( id ) && !exports.get( id ).error || videos.has( id ) && exportingOf( videos.get( id ) ) !== null;
const percentOf = ( job ) => Math.floor( job.done * 100 );

// stateOf says it in words, with percent while something goes on. canChoose and canFind are for
// somebody who may change the video.
function stateOf( video ) {
	if ( uploads.has( video.id ) ) return { text: host.text( "state.uploading" ) , percent: uploads.get( video.id ).percent };
	const job = finds.get( video.id );
	const isAway = !fileOf( video );
	if ( isAway && !linkOf( video ) ) return { text: host.text( "state.stopped" ) , canChoose: canChange( video ) };
	if ( job?.state === "waiting" ) return { text: host.text( "state.waiting" ) , percent: 0 };
	if ( job?.state === "running" ) return { text: host.text( `state.${job.text}` ) || host.text( "state.looking" ) , percent: percentOf( job ) };
	// A search of this page that failed has nothing to wait for, whatever the doc still says.
	const found = job?.error ? null : runOf( video , "find" );
	if ( !slidesOf( video ) && isLive( found ) ) return { text: host.text( `state.${found.text}` ) || host.text( "state.looking" ) , percent: Math.floor( ( Number( found.done ) || 0 ) * 100 ) };
	if ( slidesOf( video ) ) return { text: countOf( video ) };
	if ( job?.error ) return { text: host.text( isAway ? "state.not_fetched" : "state.failed" ) , failed: job.error , canFind: canChange( video ) };
	return { text: host.text( isAway ? "state.not_there" : "state.ready" ) , canFind: canChange( video ) };
}

const isOver = ( { state } ) => ![ "waiting" , "running" ].includes( state );

async function newestJob( id , ...lambdas ) {
	const { items } = await host.jobs( { doc: { collection: "videos" , id } , limit: 20 } );
	// The host puts the name of the repo in front.
	return items.find( ( job ) => lambdas.some( ( lambda ) => `/${job.lambda}`.endsWith( `/${lambda}` ) ) );
}

// follow keeps `all` up to date with a job until its end, and gives its result, or null if someone
// cancelled it. An error of the job is kept there too.
async function follow( all , id , job , draw ) {
	const about = { id: job.id , state: job.state , done: 0 , text: "loading" };
	let isCancelled = job.state === "cancelled";
	if ( !isOver( job ) ) all.set( id , about );
	draw( id );
	try {
		if ( !isOver( job ) ) for await ( const event of host.follow( job.id ) ) {
			if ( event.kind === "state" && !isOver( event ) ) about.state = event.state;
			if ( event.kind === "state" && event.state === "cancelled" ) isCancelled = true;
			if ( event.kind === "progress" ) Object.assign( about , { state: "running" , done: event.done , text: event.text } );
			draw( id );
		}
		// It throws the error of a job that failed.
		const result = isCancelled ? null : await host.result( job.id );
		all.delete( id );
		return result;
	} catch ( error ) {
		all.set( id , { state: "failed" , error: error.message , code: error.code } );
		return null;
	}
}

// watchFind follows the newest search in a video, also one that began before this page.
async function watchFind( id ) {
	if ( watched.has( id ) ) return;
	watched.add( id );
	try {
		const last = await newestJob( id , FIND , FROM_LINK );
		if ( !last || known.get( id ) === last.id ) return;
		await follow( finds , id , last , drawState );
		known.set( id , last.id );
	} catch {
		// Without an answer nothing is known of a job, and the page offers to look again.
		return;
	} finally {
		watched.delete( id );
	}
	// A search that failed was not able to give its place back, so this does.
	if ( finds.get( id )?.error ) await giveBackOwn( id , "find" , ownRuns.get( id ) );
	await readAgain( id );
}

// logRefusal keeps why a job did not start. The person only gets to try again.
function logRefusal( lambda , { code , status , source } ) {
	host.log( "warn" , "A job did not start." , { lambda , code , status , source } ).catch( () => {} );
}

// takeRun puts a run of this kind into the doc, so that nobody else starts one. It gives the job's
// input and whether it worked, and not if a live one is there. The doc is only written if nobody
// changed it since it was read. `over` is a run of this page that is known to have ended, and that
// may not have given its place back, such as when the host stopped.
async function takeRun( id , kind , over = null ) {
	const run = Array.from( crypto.getRandomValues( new Uint8Array( 12 ) ) , ( byte ) => byte.toString( 16 ).padStart( 2 , "0" ) ).join( "" );
	for ( let tries = 0; tries < 3; tries++ ) {
		const { items: [ video ] } = await host.docs.get( "videos" , [ id ] );
		if ( !video ) throw new Error( "The video is not there." );
		const there = runOf( video , kind );
		if ( isLive( there ) && there.id !== over ) return null;
		const [ now , others ] = [ timeNow() , Object.entries( runsOf( video ) ).filter( ( [ , one ] ) => isLive( one ) ) ];
		const entry = { id: run , by: host.me.name , who: host.me.id , at: now , beat: now , done: 0 , text: "waiting" };
		try {
			await host.docs.set( "videos" , id , { runs: { ...Object.fromEntries( others ) , [ kind ]: entry } } , { base_revision: video.revision , waits: false } );
			return run;
		} catch ( error ) {
			if ( error.code !== "changed" ) throw error;
		}
	}
	throw new Error( "The video keeps changing." );
}

// giveBack leaves the place of a run that did not start or did not end, if it is still this one's.
async function giveBack( id , kind , run ) {
	try {
		const { items: [ video ] } = await host.docs.get( "videos" , [ id ] );
		if ( video && runOf( video , kind )?.id === run ) await host.docs.remove( "videos" , id , [ `/runs/${kind}` ] , { base_revision: video.revision , waits: false } );
	} catch {
		// Without beats the place is free a little later anyway.
	}
}

// giveBackOwn does it for a run of this person, also one of before a reload, whose name is not known.
async function giveBackOwn( id , kind , run ) {
	try {
		const { items: [ video ] } = await host.docs.get( "videos" , [ id ] );
		const found = video && runOf( video , kind );
		if ( found && ( found.id === run || found.who === host.me.id ) ) await host.docs.remove( "videos" , id , [ `/runs/${kind}` ] , { base_revision: video.revision , waits: false } );
	} catch {
		// Without beats the place is free a little later anyway.
	}
}

// tellOf is what the notification at the end says. The name of the video is in it only if the person
// allowed that, because the host reads every notification.
function tellOf( { data } ) {
	const isNamed = data.named === true;
	return { ready: host.text( "notice.ready" ) , failed: host.text( "notice.failed" ) , named: isNamed , ...isNamed && data.title ? { name: String( data.title ) } : {} };
}

// find looks for the slides of a video, and fetches it before if it is only a link so far.
async function find( id ) {
	let lambda = FIND;
	const over = finds.get( id )?.error ? ownRuns.get( id ) : null;
	finds.delete( id );
	try {
		const run = await host.group( host.text( "state.looking" ) , async () => {
			const taken = await takeRun( id , "find" , over );
			if ( taken === null ) return null;
			try {
				const { items: [ video ] } = await host.docs.get( "videos" , [ id ] );
				const address = video && !fileOf( video ) ? linkOf( video ) : "";
				if ( address ) lambda = FROM_LINK;
				await host.start( lambda , { video: id , run: taken , docs: true , tell: tellOf( video ) , ...address && { address } } , { docs: [ { collection: "videos" , ids: [ id ] , change: true } ] } );
			} catch ( error ) {
				await giveBack( id , "find" , taken );
				throw error;
			}
			return taken;
		});
		if ( run === null ) {
			tell( "message.running_find" );
			return show();
		}
		ownRuns.set( id , run );
	} catch ( error ) {
		// The host looks whether there is a connection, because it can be back already.
		if ( error.code === "offline" ) {
			tell( "message.needs_connection" );
			return show();
		}
		logRefusal( lambda , error );
		tellAgain( "message.not_started" , () => find( id ) );
		return;
	}
	await watchFind( id );
}

// upload sends the file of a video, and has its slides found after that.
async function upload( id , file ) {
	if ( uploads.has( id ) ) return;
	const stop = new AbortController();
	uploads.set( id , { percent: 0 , stop } );
	drawState( id );
	try {
		const { id: name } = await host.files.put( "videos" , id , file , {
			signal: stop.signal,
			onProgress: ( { sent , size } ) => {
				if ( !uploads.has( id ) ) return;
				uploads.get( id ).percent = Math.floor( sent / Math.max( 1 , size ) * 100 );
				drawState( id );
			},
		});
		await host.docs.set( "videos" , id , { file: name } );
	} catch {
		uploads.delete( id );
		drawState( id );
		if ( !stop.signal.aborted ) tell( "message.not_uploaded" );
		return;
	}
	uploads.delete( id );
	await readAgain( id );
	await find( id );
}

const isVideo = ( file ) => file.type.startsWith( "video/" ) || /\.(mkv|avi|m4v|mov|mp4|webm)$/i.test( file.name );

async function add( files ) {
	message.close();
	for ( const file of files ) {
		if ( !isVideo( file ) ) {
			tell( "message.not_video" );
			continue;
		}
		try {
			const { id } = await host.docs.create( "videos" , { title: file.name.replace( /\.[^.]+$/ , "" ) , added_at: new Date().toISOString() , named: byId( "named-pick" ).checked } );
			upload( id , file );
		} catch {
			tell( "message.not_uploaded" );
		}
	}
	await show();
}

// addLink makes a video of an address. The job fetches it, so the page can be closed right after.
async function addLink( text ) {
	const address = /^[a-z][a-z0-9+.-]*:\/\//i.test( text ) ? text : `https://${text}`;
	const { protocol , hostname , username } = URL.parse( address ) ?? {};
	if ( ![ "http:" , "https:" ].includes( protocol ) || !hostname.includes( "." ) || username ) return tell( "message.no_address" );
	if ( !host.isOnline ) return tell( "message.needs_connection" );
	message.close();
	let made;
	try {
		made = await host.docs.create( "videos" , { title: "" , link: address , added_at: new Date().toISOString() , named: byId( "named-pick" ).checked } );
	} catch {
		return tellAgain( "message.not_started" , () => addLink( text ) );
	}
	byId( "link-address" ).value = "";
	await show();
	await find( made.id );
}

byId( "link" ).addEventListener( "submit" , ( event ) => {
	event.preventDefault();
	const text = byId( "link-address" ).value.trim();
	if ( text ) addLink( text );
	else byId( "link-address" ).focus();
});

// Views

// Only the newest view is drawn, also when an older one takes longer to read. `videos` has what
// was read last, by its ID.
let shown = 0;
let videos = new Map();
// Those that are being deleted.
const removed = new Set();
// The view on the screen, with the video that is open, its slide, and whether it is cropped.
let drawn = null;
let open = null;
let number = 0;
let isCropping = false;

// read gives the videos that a view needs, once everything that was changed here is saved.
async function read( id ) {
	for ( ;; ) {
		// A change that was made while this waited is not saved yet either.
		const waiting = queue;
		await waiting;
		if ( queue !== waiting ) continue;
		const before = changes;
		const all = id ? ( await host.docs.get( "videos" , [ id ] ) ).items : await host.docs.list( "videos" );
		if ( changes === before ) return all.filter( ( video ) => !removed.has( video.id ) );
	}
}

// show draws the view that is open. It changes what is there already, so it is also for docs that
// have changed.
async function show() {
	const mine = ++shown;
	const { view } = host;
	const [ , id , place ] = view.match( /^\/video\/([^/]+)(?:\/([0-9]+|crop))?$/ ) ?? [];
	if ( drawn !== null && view !== drawn ) stage.finish();
	try {
		const all = await read( id );
		if ( mine !== shown ) return;
		if ( !id ) videos = new Map( all.map( ( video ) => [ video.id , video ] ) );
		else if ( all.length === 0 ) videos.delete( id );
		else videos.set( id , all[ 0 ] );
	} catch {
		if ( mine !== shown ) return;
		if ( drawn === view ) tellAgain( "message.not_read" , show );
		else page.fail( { message: host.text( "message.not_read" ) } );
		return;
	}
	if ( told === "message.not_read" ) message.close();
	const before = { view: drawn , number , isCropping , open };
	drawn = view;
	open = id ?? null;
	const slides = id && videos.has( id ) ? slidesOf( videos.get( id ) ) ?? [] : [];
	isCropping = place === "crop" && slides.length > 0 && canChange( videos.get( id ) );
	number = slides[ place - 1 ] ? Number( place ) : 0;
	page.state = "";
	byId( "list" ).hidden = Boolean( id );
	byId( "video" ).hidden = !id || number > 0 || isCropping;
	byId( "slide" ).hidden = number === 0;
	byId( "crop" ).hidden = !isCropping;
	if ( number === 0 ) release( byId( "slide-picture" ) );
	if ( !isCropping ) release( byId( "crop-picture" ) );
	if ( !id ) drawList();
	else if ( number > 0 ) drawSlide();
	else if ( isCropping ) drawCrop();
	else drawVideo();
	if ( before.view !== null && before.view !== view ) focusAfter( before );
	for ( const video of videos.values() ) if ( ( fileOf( video ) || linkOf( video ) ) && !slidesOf( video ) && !finds.get( video.id )?.error ) watchFind( video.id );
	if ( slides.length > 0 ) {
		watchExport( id );
		watchOutside( id );
	}
	watchBeats();
}

// A run that does not write any more only shows as dead once somebody looks, so the page looks
// again while any run is shown.
let beating = 0;

function watchBeats() {
	clearTimeout( beating );
	const isShown = [ ...videos.values() ].some( ( video ) => [ "find" , ...KINDS ].some( ( kind ) => isLive( runOf( video , kind ) ) ) );
	if ( isShown ) beating = setTimeout( show , RUN_ALIVE / 10 );
}

// focusAfter goes on where the person was, if what had the focus is not on the screen any more.
function focusAfter( before ) {
	const { activeElement } = document;
	if ( !document.hasFocus() || activeElement && activeElement !== document.body && activeElement.checkVisibility() ) return;
	let target = document.querySelector( "main:not([hidden]) h1" );
	if ( !open && before.open ) target = rows.get( before.open ) ?? target;
	if ( open && !byId( "video" ).hidden && before.isCropping ) target = byId( "video-crop" );
	if ( open && !byId( "video" ).hidden && before.number > 0 ) target = byId( "video-slides" ).children[ before.number - 1 ]?.querySelector( ".slide-open" ) ?? target;
	target.focus();
}

async function go( view , options ) {
	message.close();
	await host.go( view , options );
	await show();
}

// readAgain gets a video that a job or an upload has changed.
async function readAgain( id ) {
	if ( id === open || open === null ) return show();
}

// arrange puts these elements into another one, and touches nothing if they are there already.
function arrange( parent , elements ) {
	if ( elements.length === parent.children.length && elements.every( ( element , at ) => element === parent.children[ at ] ) ) return;
	const { activeElement } = document;
	parent.replaceChildren( ...elements );
	if ( activeElement !== document.activeElement && parent.contains( activeElement ) ) activeElement.focus( { preventScroll: true } );
}

// drawState changes only what is said of a video, wherever that is on the screen.
function drawState( id ) {
	const video = videos.get( id );
	if ( !video ) return;
	const { text , percent , failed , canChoose = false , canFind = false } = stateOf( video );
	const row = rows.get( id );
	if ( row ) row.querySelector( ".row-state" ).textContent = percent === undefined ? text : host.text( "list.progress" , { text , percent } );
	if ( open !== id ) return;
	const said = canChoose ? host.text( "video.choose_hint" ) : slidesOf( video )?.length === 0 && percent === undefined ? host.text( "video.none" ) : text;
	// The same text again would be read out again.
	if ( byId( "video-state-text" ).textContent !== said ) byId( "video-state-text" ).textContent = said;
	byId( "video-progress" ).hidden = percent === undefined;
	byId( "video-progress" ).value = percent ?? 0;
	byId( "video-progress" ).setAttribute( "aria-label" , text );
	byId( "video-failed" ).hidden = !failed;
	byId( "video-failed" ).textContent = failed ?? "";
	byId( "video-choose" ).hidden = !canChoose;
	byId( "video-find" ).hidden = !canFind;
	byId( "video-find" ).textContent = host.text( fileOf( video ) ? "video.find" : "video.fetch" );
}

// The list

const rows = new Map();

// Whether the names are allowed is as in the newest video, until the person says something else.
let isNamedSet = false;
byId( "named-pick" ).addEventListener( "change" , () => { isNamedSet = true; } );

function drawList() {
	const all = [ ...videos.values() ].sort( ( a , b ) => addedAt( b ) - addedAt( a ) );
	if ( !isNamedSet ) byId( "named-pick" ).checked = all.find( ( video ) => !video.list )?.data.named === true;
	for ( const id of rows.keys() ) if ( !videos.has( id ) ) rows.delete( id );
	for ( const { id } of all ) {
		if ( rows.has( id ) ) continue;
		const row = byId( "row" ).content.firstElementChild.cloneNode( true );
		row.addEventListener( "click" , () => go( `/video/${id}` ) );
		rows.set( id , row );
	}
	arrange( byId( "list-videos" ) , all.map( ( { id } ) => rows.get( id ) ) );
	byId( "list-videos" ).hidden = all.length === 0;
	byId( "list-empty" ).hidden = all.length > 0;
	for ( const video of all ) {
		rows.get( video.id ).querySelector( ".row-title" ).textContent = titleOf( video );
		rows.get( video.id ).querySelector( ".row-shared" ).hidden = !video.list;
		drawState( video.id );
	}
}

// What the file that is chosen next is for: a video that is there, or a new one.
let chosenFor = null;

function choose( id ) {
	chosenFor = id;
	byId( "choose" ).value = "";
	byId( "choose" ).click();
}

byId( "list-add" ).addEventListener( "click" , () => choose( null ) );
byId( "choose" ).addEventListener( "change" , ( { target } ) => {
	if ( target.files.length === 0 ) return;
	message.close();
	if ( chosenFor ) upload( chosenFor , target.files[ 0 ] );
	else add( [ ...target.files ] );
});
document.addEventListener( "dragover" , ( event ) => {
	event.preventDefault();
	byId( "drop" ).classList.add( "is-over" );
});
document.addEventListener( "dragleave" , ( event ) => { if ( !event.relatedTarget ) byId( "drop" ).classList.remove( "is-over" ); } );
document.addEventListener( "drop" , ( event ) => {
	event.preventDefault();
	byId( "drop" ).classList.remove( "is-over" );
	if ( event.dataTransfer.files.length > 0 && open === null ) add( [ ...event.dataTransfer.files ] );
});

// Pictures

// release gives back the memory of the picture that an element shows.
function release( picture ) {
	if ( picture.src ) URL.revokeObjectURL( picture.src );
	picture.removeAttribute( "src" );
	delete picture.dataset.file;
}

async function load( picture , file , size ) {
	if ( picture.dataset.file === file ) return;
	release( picture );
	picture.dataset.file = file;
	try {
		const { blob } = await host.files.get( file , { size } );
		// It can be for another one by now.
		if ( picture.dataset.file === file ) picture.src = URL.createObjectURL( blob );
	} catch {
		if ( picture.dataset.file !== file ) return;
		release( picture );
		tellAgain( "message.not_shown" , show );
	}
}

// The pictures of a long lecture are read once they come near the screen. In a frame the margin only
// counts if the root is named.
const observer = new IntersectionObserver( ( entries ) => {
	for ( const { target , isIntersecting } of entries ) {
		if ( !isIntersecting ) continue;
		observer.unobserve( target );
		load( target , target.closest( ".slide-card" ).dataset.slide , "small" );
	}
} , { root: document , rootMargin: "400px" } );

// One video

// The card of each slide of one video, by its file.
const cards = new Map();
let cardsOf = null;

function dropCard( file ) {
	const picture = cards.get( file ).querySelector( "img" );
	observer.unobserve( picture );
	release( picture );
	cards.delete( file );
}

function cardOf( file ) {
	if ( cards.has( file ) ) return cards.get( file );
	const card = byId( "card" ).content.firstElementChild.cloneNode( true );
	card.dataset.slide = file;
	const place = () => slidesOf( videos.get( open ) ).findIndex( ( slide ) => slide.file === file );
	card.querySelector( ".slide-open" ).addEventListener( "click" , () => go( `/video/${open}/${place() + 1}` ) );
	card.querySelector( "input" ).addEventListener( "change" , ( { target } ) => pickAt( place() , target.checked ) );
	// Firefox does nothing for a press with Shift on the text of a check box.
	card.querySelector( ".pick" ).addEventListener( "click" , ( event ) => {
		if ( !event.shiftKey || event.target.matches( "input" ) ) return;
		event.preventDefault();
		card.querySelector( "input" ).click();
	});
	cards.set( file , card );
	return card;
}

function drawVideo() {
	const video = videos.get( open );
	byId( "video-there" ).hidden = !video;
	byId( "video-missing" ).hidden = Boolean( video );
	if ( !video ) return;
	byId( "video-title" ).textContent = titleOf( video );
	const mayChange = canChange( video );
	byId( "video-read-only" ).hidden = mayChange;
	byId( "video-delete" ).hidden = !mayChange;
	byId( "video-hint-text" ).textContent = host.text( mayChange ? "video.hint" : "video.hint_read" );
	byId( "video-hint-keys" ).hidden = !mayChange;
	for ( const name of [ "video-here" , "video-share" ] ) if ( byId( name ).getAttribute( "doc" ) !== open ) byId( name ).setAttribute( "doc" , open );
	const slides = slidesOf( video ) ?? [];
	const files = new Set( slides.map( ( { file } ) => file ) );
	for ( const file of [ ...cards.keys() ] ) if ( cardsOf !== open || !files.has( file ) ) dropCard( file );
	if ( cardsOf !== open ) lastPicked = -1;
	cardsOf = open;
	arrange( byId( "video-slides" ) , [ ...files ].map( cardOf ) );
	const crop = cropOf( video.data.crop );
	for ( const [ at , slide ] of slides.entries() ) {
		const card = cards.get( slide.file );
		const values = { number: at + 1 , time: timeOf( slide ) };
		const picture = card.querySelector( "img" );
		showPart( card.querySelector( ".part" ) , slide , crop );
		if ( picture.dataset.file !== slide.file ) observer.observe( picture );
		card.querySelector( ".slide-time" ).textContent = values.time;
		card.querySelector( ".slide-open" ).setAttribute( "aria-label" , host.text( "video.slide" , values ) );
		card.querySelector( "input" ).setAttribute( "aria-label" , host.text( "video.pick" , values ) );
	}
	byId( "video-hint" ).hidden = slides.length === 0;
	for ( const name of [ "video-export" , "video-crop" ] ) byId( name ).hidden = slides.length === 0 || !mayChange;
	byId( "video-publish" ).hidden = slides.length === 0 || !mayChange;
	drawPicks();
	drawFiles();
	drawSite();
	drawOutside( open );
	drawExport( open );
	drawState( open );
	noticeExports( video );
}

// Which slides are used

let lastPicked = -1;
let hasShift = false;
for ( const name of [ "keydown" , "keyup" , "pointerdown" ] ) document.addEventListener( name , ( event ) => { hasShift = event.shiftKey; } , true );
addEventListener( "blur" , () => { hasShift = false; } );

function drawPicks() {
	const video = videos.get( open );
	if ( !video ) return;
	const leftOut = leftOutOf( video );
	for ( const [ file , card ] of cards ) {
		const field = card.querySelector( "input" );
		field.checked = !leftOut.has( file );
		field.disabled = isBusy( open ) || !canChange( video );
		card.classList.toggle( "is-left-out" , leftOut.has( file ) );
	}
	if ( number === 0 ) return;
	const isLeftOut = leftOut.has( slidesOf( video )[ number - 1 ].file );
	byId( "slide-pick" ).checked = !isLeftOut;
	byId( "slide-pick" ).disabled = isBusy( open ) || !canChange( video );
	byId( "slide-part" ).classList.toggle( "is-left-out" , isLeftOut );
}

// pickAt uses a slide or leaves it out. With Shift it does the same with all of them from the one
// that was changed before.
function pickAt( at , isUsed ) {
	const video = videos.get( open );
	if ( !canChange( video ) ) return;
	const from = hasShift && lastPicked >= 0 && number === 0 ? lastPicked : at;
	const leftOut = leftOutOf( video );
	const files = slidesOf( video )
		.slice( Math.min( from , at ) , Math.max( from , at ) + 1 )
		.map( ( { file } ) => file )
		.filter( ( file ) => leftOut.has( file ) === isUsed );
	lastPicked = at;
	if ( isBusy( open ) ) tell( "message.busy" );
	else if ( files.length > 0 ) {
		for ( const file of files ) if ( isUsed ) leftOut.delete( file ); else leftOut.add( file );
		video.data.left_out = [ ...leftOut ];
		const { id } = video;
		save( () => isUsed ? host.docs.removeFromList( "videos" , id , "left_out" , files ) : host.docs.addToList( "videos" , id , "left_out" , files , { skip_present: true } ) );
	}
	drawPicks();
	drawState( open );
}

// togglePick is for the shortcut: the slide that is open, or the one with the focus.
function togglePick() {
	if ( !open || isCropping ) return;
	const card = document.activeElement?.closest( ".slide-card" );
	const field = number > 0 ? byId( "slide-pick" ) : card?.querySelector( "input" );
	if ( !field ) return;
	const at = number > 0 ? number - 1 : [ ...byId( "video-slides" ).children ].indexOf( card );
	pickAt( at , !field.checked );
	// With all slides on the screen, the line above them says it.
	if ( number > 0 ) host.announce( countOf( videos.get( open ) ) );
}

byId( "slide-pick" ).addEventListener( "change" , ( { target } ) => pickAt( number - 1 , target.checked ) );

// Exporting

const nameOf = ( kind ) => host.text( `export.${kind}` );

function drawExport( id ) {
	if ( id !== open ) return;
	const job = exports.get( id );
	const video = videos.get( id );
	const isMine = Boolean( job ) && !job.error;
	// Somebody else's, or one that this page did not start.
	const other = !isMine && video ? exportingOf( video ) : null;
	const [ state , cancel , start ] = [ byId( "export-state" ) , byId( "export-cancel" ) , byId( "video-export" ) ];
	const hadFocus = document.hasFocus() && ( document.activeElement === cancel || document.activeElement === start );
	state.hidden = !isBusy( id );
	start.disabled = isBusy( id );
	cancel.hidden = !isMine;
	byId( "export-failed" ).hidden = !job?.error;
	byId( "export-failed" ).textContent = job?.error ?? "";
	if ( isMine || other ) {
		const step = isMine ? job.state === "running" ? job.text : "waiting" : other.run.text;
		const text = host.text( `export.${step}` ) || host.text( "export.loading" );
		const said = isMine ? text : host.text( "export.by_other" , { name: String( other.run.by ?? "" ).trim() || host.text( "export.somebody" ) , kind: nameOf( other.kind ) , step: text } );
		if ( byId( "export-text" ).textContent !== said ) byId( "export-text" ).textContent = said;
		byId( "export-progress" ).value = isMine ? percentOf( job ) : Math.floor( ( Number( other.run.done ) || 0 ) * 100 );
		byId( "export-progress" ).setAttribute( "aria-label" , said );
	}
	// The button that was pressed is gone now.
	if ( hadFocus ) ( isMine ? cancel : start ).focus();
	drawPicks();
	if ( isCropping ) drawCropBusy();
}

// The file that the doc had of each kind when this page saw somebody else's run of it begin, by the
// video and the kind. It tells how the run ended.
const seenExports = new Map();
let noticed = null;

// noticeExports says how an export of somebody else ended, once the page has seen it go on.
function noticeExports( video ) {
	if ( noticed !== video.id ) seenExports.clear();
	noticed = video.id;
	for ( const kind of KINDS ) {
		const [ run , isMine ] = [ runOf( video , kind ) , exports.has( video.id ) && !exports.get( video.id ).error ];
		if ( isMine ) seenExports.delete( kind );
		else if ( isLive( run ) ) {
			if ( !seenExports.has( kind ) ) seenExports.set( kind , exportOf( video , kind )?.file ?? "" );
		} else if ( seenExports.has( kind ) ) {
			const before = seenExports.get( kind );
			seenExports.delete( kind );
			const made = exportOf( video , kind );
			if ( made && made.file !== before ) tell( "export.ready" , { values: { kind: nameOf( kind ) } , button: "export.save" , run: () => saveExport( video , kind ) } );
			else tell( "export.stopped" , { values: { kind: nameOf( kind ) } } );
		}
	}
}

// What the rows of the files show now.
let filesShown = "";

function drawFiles() {
	const video = videos.get( open );
	const all = KINDS.map( ( kind ) => ( { kind , made: exportOf( video , kind ) } ) ).filter( ( { made } ) => made );
	byId( "video-files" ).hidden = all.length === 0;
	const now = JSON.stringify( [ open , all , video.data.google , hasGoogle , canChange( video ) ] );
	if ( now === filesShown ) return;
	filesShown = now;
	const format = new Intl.DateTimeFormat( undefined , { dateStyle: "medium" , timeStyle: "short" , timeZone: host.me.time_zone } );
	byId( "video-files" ).replaceChildren( ...all.map( ( { kind , made } ) => {
		const row = byId( "file" ).content.firstElementChild.cloneNode( true );
		const at = new Date( made.made_at );
		const time = Number.isNaN( at.getTime() ) ? "?" : format.format( at );
		row.querySelector( ".file-about" ).textContent = host.text( "export.file" , { kind: nameOf( kind ) , pages: Number( made.pages ) || "?" , time } );
		row.querySelector( ".file-save" ).setAttribute( "aria-label" , host.text( "export.save_kind" , { kind: nameOf( kind ) } ) );
		row.querySelector( ".file-save" ).addEventListener( "click" , () => saveExport( video , kind ) );
		if ( kind === "pptx" ) {
			const { google } = video.data;
			const link = google?.of === made.file ? webOf( google.link ) : "";
			const [ opens , sends ] = [ row.querySelector( ".file-google" ) , row.querySelector( ".file-send" ) ];
			opens.hidden = !link;
			if ( link ) opens.href = link;
			sends.hidden = Boolean( link ) || !hasGoogle || !canChange( video );
			sends.addEventListener( "click" , askGoogle );
		}
		return row;
	}));
}

async function saveExport( video , kind ) {
	try {
		await host.saveFile( exportOf( video , kind ).file , `${titleOf( video )}.${kind}` );
	} catch ( error ) {
		// After an undo the video can name a file that a newer one has replaced.
		tell( [ "no_file" , "not_found" ].includes( error.code ) ? "message.no_file" : "message.file_not_saved" );
	}
}

async function askExport() {
	const video = videos.get( open );
	if ( !open || !video || !canChange( video ) || number > 0 || isCropping || !slidesOf( video )?.length || byId( "export" ).isOpen ) return;
	if ( isBusy( open ) ) return tell( "message.busy" );
	if ( !host.isOnline ) return tell( "message.needs_connection" );
	const leftOut = leftOutOf( video );
	if ( slidesOf( video ).every( ( { file } ) => leftOut.has( file ) ) ) return tell( "message.no_slides" );
	byId( "export-count" ).textContent = countOf( video );
	if ( !await byId( "export" ).show() || open !== video.id ) return;
	await startExport( video.id , { kind: byId( "export-kind" ).value , size: byId( "export-size" ).value } );
}

async function startExport( id , options ) {
	message.close();
	// From here on nothing is written to the doc, and what was written before has to be there.
	exports.set( id , { state: "waiting" , done: 0 } );
	drawExport( id );
	await queue;
	let job;
	let run;
	try {
		// The place in the doc and the job are one step for Undo.
		run = await host.group( host.text( "export.heading" ) , async () => {
			const taken = await takeRun( id , options.kind );
			if ( taken === null ) return null;
			try {
				job = await host.start( EXPORT , { video: id , ...options , run: taken } , { docs: [ { collection: "videos" , ids: [ id ] , change: true } ] } );
			} catch ( error ) {
				await giveBack( id , options.kind , taken );
				throw error;
			}
			return taken;
		});
	} catch ( error ) {
		logRefusal( EXPORT , error );
		exports.delete( id );
		drawExport( id );
		tellAgain( "message.not_exported" , () => startExport( id , options ) );
		return;
	}
	if ( run === null ) {
		// Somebody else was first. What they do shows in the doc.
		exports.delete( id );
		tell( "message.running" );
		await show();
		return;
	}
	Object.assign( exports.get( id ) , { run , kind: options.kind } );
	if ( exports.get( id ).isUnwanted ) host.cancel( job ).catch( () => {} );
	await followExport( id , { id: job , state: "waiting" } );
}

async function followExport( id , job ) {
	const { run , kind: started } = exports.get( id ) ?? {};
	const result = await follow( exports , id , job , drawExport );
	// A run that ended badly may not have left its place.
	if ( result === null && run ) await giveBack( id , started , run );
	drawExport( id );
	await readAgain( id );
	const video = videos.get( id );
	const kind = video && result?.file && KINDS.find( ( kind ) => exportOf( video , kind )?.file === result.file );
	if ( kind ) tell( "export.ready" , { values: { kind: nameOf( kind ) } , button: "export.save" , run: () => saveExport( video , kind ) } );
}

// watchExport finds an export again that began before this page.
async function watchExport( id ) {
	const key = `export ${id}`;
	if ( isBusy( id ) || watched.has( key ) ) return;
	watched.add( key );
	try {
		const last = await newestJob( id , EXPORT );
		if ( last && !isOver( last ) && !isBusy( id ) ) await followExport( id , last );
	} catch {
		// It is only not shown.
	} finally {
		watched.delete( key );
	}
}

byId( "video-export" ).addEventListener( "click" , askExport );
byId( "export-cancel" ).addEventListener( "click" , () => {
	const job = exports.get( open );
	// Without an ID it is only just being started.
	if ( job?.id ) host.cancel( job.id ).catch( () => {} );
	else if ( job ) job.isUnwanted = true;
});

// Google Slides and the public site

// The job of each video that sends something out, by its ID, as in `exports`. Its lambda is in it too.
const outside = new Map();
// Whether the owner has set Google up here.
let hasGoogle = false;

function drawOutside( id ) {
	if ( id !== open ) return;
	const job = outside.get( id );
	const isOn = Boolean( job ) && !job.error;
	byId( "outside-state" ).hidden = !isOn;
	byId( "outside-failed" ).hidden = !job?.error;
	byId( "outside-failed" ).textContent = job?.code === "not_a_publisher" ? host.text( "site.not_set_up" ) : job?.error ?? "";
	for ( const button of [ byId( "video-publish" ) , byId( "site-down" ) , ...document.querySelectorAll( ".file-send" ) ] ) button.disabled = isOn;
	if ( !isOn ) return;
	const said = host.text( job.says ?? "site.publishing" );
	if ( byId( "outside-text" ).textContent !== said ) byId( "outside-text" ).textContent = said;
	byId( "outside-progress" ).value = percentOf( job );
	byId( "outside-progress" ).setAttribute( "aria-label" , said );
}

function drawSite() {
	const video = videos.get( open );
	const address = webOf( video.data.site?.address );
	byId( "video-site" ).hidden = !address;
	byId( "site-down" ).hidden = !canChange( video );
	if ( !address ) return;
	const front = webOf( video.data.site.front_address );
	byId( "site-address" ).href = byId( "site-address" ).textContent = address;
	byId( "site-front" ).hidden = !front;
	if ( front ) byId( "site-front" ).href = byId( "site-front" ).textContent = front;
}

// sendOut starts a job that sends something out of the host, and says what became of it.
async function sendOut( id , lambda , input , says , ready ) {
	if ( outside.has( id ) && !outside.get( id ).error ) return;
	if ( !host.isOnline ) return tell( "message.needs_connection" );
	message.close();
	outside.set( id , { state: "waiting" , done: 0 , says } );
	drawOutside( id );
	await queue;
	let job;
	try {
		job = await host.start( lambda , { video: id , ...input } , { docs: [ { collection: "videos" , ids: [ id ] , change: true } ] } );
	} catch ( error ) {
		logRefusal( lambda , error );
		outside.delete( id );
		drawOutside( id );
		// The person said no to the question of the host.
		if ( error.code === "not_allowed" ) return;
		if ( error.code === "not_a_publisher" ) tell( "site.not_set_up" );
		else tellAgain( "message.not_sent" , () => sendOut( id , lambda , input , says , ready ) );
		return;
	}
	await followOutside( id , { id: job , state: "waiting" } , says , ready );
}

async function followOutside( id , job , says , ready ) {
	const draw = () => {
		if ( outside.has( id ) ) outside.get( id ).says = says;
		drawOutside( id );
	};
	await follow( outside , id , job , draw );
	const isDone = !outside.get( id )?.error;
	drawOutside( id );
	await readAgain( id );
	if ( isDone ) tell( ready );
}

// watchOutside finds such a job again that began before this page.
async function watchOutside( id ) {
	const key = `outside ${id}`;
	if ( outside.has( id ) || watched.has( key ) ) return;
	watched.add( key );
	try {
		const last = await newestJob( id , GOOGLE , PUBLISH );
		if ( !last || isOver( last ) || outside.has( id ) ) return;
		const isGoogle = last.lambda.endsWith( GOOGLE );
		await followOutside( id , last , isGoogle ? "google.sending" : "site.publishing" , isGoogle ? "google.ready" : "site.ready" );
	} catch {
		// It is only not shown.
	} finally {
		watched.delete( key );
	}
}

async function askGoogle() {
	const id = open;
	if ( !host.isOnline ) return tell( "message.needs_connection" );
	if ( !await byId( "google" ).show() ) return;
	try {
		// If it is not connected, the host asks in place of this page, and loads it again after that.
		if ( !await host.services.connect( "google" ) ) return tell( "google.connect" );
	} catch {
		return tell( "google.connect" );
	}
	await sendOut( id , GOOGLE , {} , "google.sending" , "google.ready" );
}

async function askPublish() {
	const video = videos.get( open );
	if ( !host.isOnline ) return tell( "message.needs_connection" );
	const leftOut = leftOutOf( video );
	if ( slidesOf( video ).every( ( { file } ) => leftOut.has( file ) ) ) return tell( "message.no_slides" );
	byId( "publish-count" ).textContent = countOf( video );
	byId( "publish-front" ).checked = Boolean( video.data.site?.front );
	if ( !await byId( "publish" ).show() || open !== video.id ) return;
	const texts = Object.fromEntries( [ "slide" , "before" , "after" , "keys" ].map( ( name ) => [ name , host.text( `site.${name}` , { number: "{number}" , count: "{count}" } ) ] ) );
	texts.language = document.documentElement.lang || "en";
	await sendOut( video.id , PUBLISH , { front: byId( "publish-front" ).checked , texts } , "site.publishing" , "site.ready" );
}

byId( "video-publish" ).addEventListener( "click" , askPublish );
byId( "site-down" ).addEventListener( "click" , () => sendOut( open , PUBLISH , { down: true } , "site.taking_down" , "site.is_down" ) );

byId( "video-back" ).addEventListener( "click" , () => go( "/" , { back: true } ) );
byId( "video-choose" ).addEventListener( "click" , () => choose( open ) );
byId( "video-find" ).addEventListener( "click" , () => find( open ) );

// remove deletes a video. The host keeps it, so nobody is asked first, and Undo brings it back.
async function remove( id ) {
	removed.add( id );
	uploads.get( id )?.stop.abort();
	// An undo leads to where the change was made, and that is the list.
	if ( open === id ) await go( "/" , { back: true } );
	else show();
	const done = save( async () => {
		try {
			const { items } = await host.jobs( { doc: { collection: "videos" , id } , limit: 20 } );
			for ( const job of items ) if ( !isOver( job ) ) await host.cancel( job.id );
			await host.docs.delete( "videos" , id );
		} catch ( error ) {
			// An earlier try may have worked, and only its answer was lost.
			if ( error.code !== "not_found" ) throw error;
		} finally {
			removed.delete( id );
		}
	} , "message.not_deleted" , () => remove( id ) );
	tell( "message.deleted" , { button: "message.undo" , run: async () => { if ( await done ) await host.undo(); } } );
}

byId( "video-delete" ).addEventListener( "click" , () => remove( open ) );

// One slide

function drawSlide() {
	const video = videos.get( open );
	const slides = slidesOf( video );
	const slide = slides[ number - 1 ];
	const picture = byId( "slide-picture" );
	byId( "slide-title" ).textContent = picture.alt = host.text( "video.slide" , { number , time: timeOf( slide ) } );
	setSteps( "slide" , number , slides.length );
	showPart( byId( "slide-part" ) , slide , cropOf( video.data.crop ) );
	drawPicks();
	load( picture , slide.file );
}

// setSteps switches off the button that leads nowhere, and keeps the focus on the other one.
function setSteps( name , place , count ) {
	const [ before , after ] = [ byId( `${name}-before` ) , byId( `${name}-after` ) ];
	const had = document.activeElement;
	before.disabled = place <= 1;
	after.disabled = place >= count;
	if ( had === before && before.disabled ) after.focus();
	if ( had === after && after.disabled ) before.focus();
}

// Back leads to all slides, however many were looked at.
function step( by ) {
	if ( isCropping ) return stepCrop( by );
	if ( number > 0 && !byId( by < 0 ? "slide-before" : "slide-after" ).disabled ) go( `/video/${open}/${number + by}` , { replace: true } );
}

for ( const name of [ "slide" , "crop" ] ) {
	byId( `${name}-back` ).addEventListener( "click" , () => go( `/video/${open}` , { back: true } ) );
	byId( `${name}-before` ).addEventListener( "click" , () => step( -1 ) );
	byId( `${name}-after` ).addEventListener( "click" , () => step( 1 ) );
}

byId( "slide-save" ).addEventListener( "click" , async () => {
	const video = videos.get( open );
	const slide = slidesOf( video )[ number - 1 ];
	const crop = cropOf( video.data.crop );
	const name = `${titleOf( video )} ${number}.jpg`;
	try {
		await host.saveFile( crop ? await cut( ( await host.files.get( slide.file ) ).blob , crop ) : slide.file , name );
	} catch {
		tell( "message.not_saved" );
	}
});

// Cropping

// The slide that is shown there, counted from 0.
let cropAt = 0;
const stage = stageOf( {
	stage: byId( "crop-stage" ),
	box: byId( "crop-box" ),
	fields: Object.fromEntries( [ "left" , "top" , "width" , "height" ].map( ( name ) => [ name , byId( `crop-${name}` ) ] ) ),
	onKeys: ( values ) => host.announce( host.text( "crop.now" , values ) ),
	onCrop( crop ) {
		const video = videos.get( cropped );
		if ( !video || !canChange( video ) || isBusy( cropped ) || JSON.stringify( cropOf( video.data.crop ) ) === JSON.stringify( crop ) ) return;
		video.data.crop = crop;
		const { id } = video;
		save( () => host.docs.set( "videos" , id , { crop } , { clash: "last" } ) );
	},
});
// The video on the stage. Its last change can be saved after the person left.
let cropped = null;

function openCrop() {
	if ( open && !isCropping && slidesOf( videos.get( open ) )?.length && canChange( videos.get( open ) ) ) go( `/video/${open}/crop` );
}

function drawCrop() {
	const video = videos.get( open );
	const slides = slidesOf( video );
	const leftOut = leftOutOf( video );
	if ( cropped !== open ) cropAt = Math.max( 0 , slides.findIndex( ( { file } ) => !leftOut.has( file ) ) );
	cropped = open;
	cropAt = Math.min( cropAt , slides.length - 1 );
	stage.show( cropOf( video.data.crop ) );
	byId( "crop-suggested" ).hidden = !cropOf( video.data.crop_suggested );
	drawCropSlide();
	drawCropBusy();
}

function drawCropSlide() {
	const slides = slidesOf( videos.get( open ) );
	const slide = slides[ cropAt ];
	const { width , height } = shapeOf( slide );
	const picture = byId( "crop-picture" );
	byId( "crop-stage" ).style.setProperty( "--shape" , String( width / height ) );
	picture.alt = host.text( "video.slide" , { number: cropAt + 1 , time: timeOf( slide ) } );
	setSteps( "crop" , cropAt + 1 , slides.length );
	load( picture , slide.file );
}

function drawCropBusy() {
	stage.disabled = isBusy( open );
	byId( "crop-busy" ).hidden = !isBusy( open );
	for ( const name of [ "crop-suggested" , "crop-whole" ] ) byId( name ).disabled = isBusy( open );
}

function stepCrop( by ) {
	if ( byId( by < 0 ? "crop-before" : "crop-after" ).disabled ) return;
	cropAt += by;
	drawCropSlide();
}

byId( "video-crop" ).addEventListener( "click" , openCrop );
byId( "crop-suggested" ).addEventListener( "click" , () => stage.use( cropOf( videos.get( open ).data.crop_suggested ) ) );
byId( "crop-whole" ).addEventListener( "click" , () => stage.use( null ) );

// Start

await host.ready;
for ( const name of [ "slide" , "crop" ] ) for ( const way of [ "before" , "after" ] ) byId( `${name}-${way}` ).setAttribute( "aria-label" , host.text( `slide.${way}` ) );
byId( "crop-box" ).setAttribute( "aria-label" , host.text( "crop.box" ) );
page.addEventListener( "retry" , show );
host.on( "view" , show );
host.onChange( show );
document.addEventListener( "visibilitychange" , () => { if ( document.hidden ) stage.finish(); else show(); } );
addEventListener( "pagehide" , () => stage.finish() );
await show();

// A visitor has no accounts, and without an answer the button is only not there.
host.services.list().then( ( all ) => {
	hasGoogle = all.some( ( one ) => one.service === "google" && one.is_known );
	if ( open && videos.has( open ) && !byId( "video" ).hidden ) drawFiles();
}).catch( () => {} );

const SHORTCUTS = [
	{ id: "add" , keys: "n" , run: () => { if ( !open ) choose( null ); } },
	{ id: "before" , keys: "ArrowLeft" , run: () => step( -1 ) },
	{ id: "after" , keys: "ArrowRight" , run: () => step( 1 ) },
	{ id: "pick" , keys: "x" , run: togglePick },
	{ id: "crop" , keys: "c" , run: openCrop },
	{ id: "export" , keys: "e" , run: askExport },
];
for ( const shortcut of SHORTCUTS ) await host.shortcuts.add( shortcut );
