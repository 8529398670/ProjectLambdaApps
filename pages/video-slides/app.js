// Videos, each a doc with its file and the slides that were found in it. The list is the view "/",
// a video is "/video/<id>", and one of its slides "/video/<id>/<number>".

const byId = ( id ) => document.getElementById( id );
const LAMBDA = "lambdas/find-slides";

// Any page or lambda can write a doc, so a field can be missing or have another type.
const titleOf = ( video ) => String( video.data.title ?? "" ).trim() || host.text( "list.untitled" );
const fileOf = ( video ) => typeof video.data.file === "string" ? video.data.file : "";
const slidesOf = ( video ) => Array.isArray( video.data.slides ) ? video.data.slides.filter( ( slide ) => typeof slide?.file === "string" ) : null;

// The host only says in which second a doc was made, and many videos can come at once.
const addedAt = ( video ) => Date.parse( video.data.added_at ) || Date.parse( video.created_at );

function timeOf( slide ) {
	const seconds = Math.max( 0 , Math.floor( Number( slide.at ) || 0 ) );
	const [ hours , minutes , rest ] = [ Math.floor( seconds / 3600 ) , Math.floor( seconds / 60 ) % 60 , seconds % 60 ];
	return [ ...hours ? [ hours , String( minutes ).padStart( 2 , "0" ) ] : [ minutes ] , String( rest ).padStart( 2 , "0" ) ].join( ":" );
}

// Messages

let again = null;

// tell shows what went wrong, with a button if there is something to do again.
function tell( name , work = null ) {
	again = work;
	byId( "message-text" ).textContent = host.text( name );
	byId( "message-again" ).hidden = !work;
	byId( "message" ).hidden = false;
}

function hideMessage() {
	byId( "message" ).hidden = true;
}

byId( "message-again" ).addEventListener( "click" , () => { hideMessage(); again(); } );
byId( "message-close" ).addEventListener( "click" , hideMessage );

// What happens to each video now

// By the ID of a video: how much of it this page has sent, and how its job is, with state, done,
// text and error.
const uploads = new Map();
const jobs = new Map();
const watched = new Set();

// stateOf says it in words, with percent while something goes on.
function stateOf( video ) {
	if ( uploads.has( video.id ) ) return { text: host.text( "state.uploading" ) , percent: uploads.get( video.id ) };
	if ( !fileOf( video ) ) return { text: host.text( "state.stopped" ) , canChoose: true };
	const job = jobs.get( video.id );
	if ( job?.state === "waiting" ) return { text: host.text( "state.waiting" ) , percent: 0 };
	if ( job?.state === "running" ) return { text: host.text( `state.${job.text}` ) || host.text( "state.looking" ) , percent: Math.floor( job.done * 100 ) };
	const slides = slidesOf( video );
	if ( slides ) return { text: host.text( "state.slides" , { slides: slides.length } ) };
	if ( job?.error ) return { text: host.text( "state.failed" ) , failed: job.error , canFind: true };
	return { text: host.text( "state.ready" ) , canFind: true };
}

// watch follows the newest job of a video to its end, also one that began before this page.
async function watch( id ) {
	if ( watched.has( id ) ) return;
	watched.add( id );
	try {
		const { items: [ last ] } = await host.jobs( { doc: { collection: "videos" , id } , limit: 1 } );
		if ( !last ) return;
		if ( [ "waiting" , "running" ].includes( last.state ) ) {
			const job = { state: last.state , done: 0 , text: "loading" };
			jobs.set( id , job );
			drawState( id );
			for await ( const event of host.follow( last.id ) ) {
				if ( event.kind === "state" && [ "waiting" , "running" ].includes( event.state ) ) job.state = event.state;
				if ( event.kind === "progress" ) Object.assign( job , { state: "running" , done: event.done , text: event.text } );
				drawState( id );
			}
		}
		// It throws the error of a job that failed.
		await host.result( last.id );
		jobs.delete( id );
	} catch ( error ) {
		jobs.set( id , { state: "failed" , error: error.message } );
	} finally {
		watched.delete( id );
	}
	await readAgain( id );
}

async function find( id ) {
	try {
		await host.start( LAMBDA , { video: id } , { docs: [ { collection: "videos" , ids: [ id ] , change: true } ] } );
	} catch {
		tell( "message.not_started" , () => find( id ) );
		return;
	}
	await watch( id );
}

// upload sends the file of a video, and has its slides found after that.
async function upload( id , file ) {
	if ( uploads.has( id ) ) return;
	uploads.set( id , 0 );
	drawState( id );
	try {
		const { id: name } = await host.files.put( "videos" , id , file , {
			onProgress: ( { sent , size } ) => {
				uploads.set( id , Math.floor( sent / Math.max( 1 , size ) * 100 ) );
				drawState( id );
			},
		} );
		await host.docs.set( "videos" , id , { file: name } );
	} catch {
		uploads.delete( id );
		drawState( id );
		tell( "message.not_uploaded" );
		return;
	}
	uploads.delete( id );
	await readAgain( id );
	await find( id );
}

const isVideo = ( file ) => file.type.startsWith( "video/" ) || /\.(mkv|avi|m4v|mov|mp4|webm)$/i.test( file.name );

async function add( files ) {
	hideMessage();
	for ( const file of files ) {
		if ( !isVideo( file ) ) {
			tell( "message.not_video" );
			continue;
		}
		try {
			const { id } = await host.docs.create( "videos" , { title: file.name.replace( /\.[^.]+$/ , "" ) , added_at: new Date().toISOString() } );
			upload( id , file );
		} catch {
			tell( "message.not_uploaded" );
		}
	}
	await show();
}

// Views

// Only the newest view is drawn, also when an older one takes longer to read. `videos` has what
// was read last, by its ID.
let shown = 0;
let videos = new Map();
// The video and the slide that are open.
let open = null;
let number = 0;

async function show() {
	const mine = ++shown;
	const [ , id , place ] = host.view.match( /^\/video\/([^/]+)(?:\/([0-9]+))?$/ ) ?? [];
	try {
		if ( id ) {
			const { items } = await host.docs.get( "videos" , [ id ] );
			if ( mine !== shown ) return;
			for ( const video of items ) videos.set( id , video );
			if ( items.length === 0 ) videos.delete( id );
		} else {
			const all = await host.docs.list( "videos" );
			if ( mine !== shown ) return;
			videos = new Map( all.map( ( video ) => [ video.id , video ] ) );
		}
	} catch {
		if ( mine === shown ) tell( "message.not_read" , show );
		return;
	}
	open = id ?? null;
	const slides = id && videos.has( id ) ? slidesOf( videos.get( id ) ) ?? [] : [];
	number = place && slides[ place - 1 ] ? Number( place ) : 0;
	byId( "list" ).hidden = Boolean( id );
	byId( "video" ).hidden = !id || number > 0;
	byId( "slide" ).hidden = number === 0;
	if ( !id ) drawList();
	else if ( number > 0 ) await drawSlide();
	else drawVideo();
	for ( const video of videos.values() ) if ( fileOf( video ) && !slidesOf( video ) && !jobs.get( video.id )?.error ) watch( video.id );
}

async function go( view , options ) {
	hideMessage();
	await host.go( view , options );
	await show();
}

// readAgain gets a video that a job or an upload has changed.
async function readAgain( id ) {
	try {
		const { items: [ video ] } = await host.docs.get( "videos" , [ id ] );
		if ( !video || !videos.has( id ) ) return;
		videos.set( id , video );
		drawState( id );
		if ( open === id && number === 0 ) drawVideo();
	} catch {
		tell( "message.not_read" , show );
	}
}

// drawState changes only what is said of a video, wherever that is on the screen.
function drawState( id ) {
	const video = videos.get( id );
	if ( !video ) return;
	const { text , percent , failed , canChoose = false , canFind = false } = stateOf( video );
	const row = byId( "list-videos" ).querySelector( `[data-id="${CSS.escape( id )}"] .row-state` );
	if ( row ) row.textContent = percent === undefined ? text : host.text( "list.progress" , { text , percent } );
	if ( open !== id ) return;
	byId( "video-state-text" ).textContent = canChoose ? host.text( "video.choose_hint" ) : text;
	byId( "video-progress" ).hidden = percent === undefined;
	byId( "video-progress" ).value = percent ?? 0;
	byId( "video-progress" ).setAttribute( "aria-label" , text );
	byId( "video-failed" ).hidden = !failed;
	byId( "video-failed" ).textContent = failed ?? "";
	byId( "video-choose" ).hidden = !canChoose;
	byId( "video-find" ).hidden = !canFind;
}

// The list

function drawList() {
	const all = [ ...videos.values() ].sort( ( a , b ) => addedAt( b ) - addedAt( a ) );
	byId( "list-videos" ).replaceChildren( ...all.map( ( video ) => {
		const row = byId( "row" ).content.firstElementChild.cloneNode( true );
		row.dataset.id = video.id;
		row.querySelector( ".row-title" ).textContent = titleOf( video );
		row.addEventListener( "click" , () => go( `/video/${video.id}` ) );
		return row;
	} ) );
	byId( "list-videos" ).hidden = all.length === 0;
	byId( "list-empty" ).hidden = all.length > 0;
	for ( const { id } of all ) drawState( id );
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
	hideMessage();
	if ( chosenFor ) upload( chosenFor , target.files[ 0 ] );
	else add( [ ...target.files ] );
} );
document.addEventListener( "dragover" , ( event ) => {
	event.preventDefault();
	byId( "drop" ).classList.add( "is-over" );
} );
document.addEventListener( "dragleave" , ( event ) => { if ( !event.relatedTarget ) byId( "drop" ).classList.remove( "is-over" ); } );
document.addEventListener( "drop" , ( event ) => {
	event.preventDefault();
	byId( "drop" ).classList.remove( "is-over" );
	if ( event.dataTransfer.files.length > 0 && open === null ) add( [ ...event.dataTransfer.files ] );
} );

// Pictures

// The address of each picture that is on the screen now.
let addresses = [];

function dropPictures() {
	observer.disconnect();
	for ( const address of addresses ) URL.revokeObjectURL( address );
	addresses = [];
}

async function load( picture , file , size ) {
	const mine = addresses;
	const { blob } = await host.files.get( file , { size } );
	// Another view can be open by now.
	if ( mine !== addresses ) return;
	addresses.push( picture.src = URL.createObjectURL( blob ) );
}

// The pictures of a long lecture are read once they come near the screen.
const observer = new IntersectionObserver( ( entries ) => {
	for ( const { target , isIntersecting } of entries ) {
		if ( !isIntersecting ) continue;
		observer.unobserve( target );
		load( target , target.dataset.file , "small" ).catch( () => tell( "message.not_shown" , show ) );
	}
} , { rootMargin: "400px" } );

function shape( picture , slide ) {
	const [ width , height ] = [ Number( slide.width ) || 16 , Number( slide.height ) || 9 ];
	Object.assign( picture , { width , height } );
}

// One video

function drawVideo() {
	const video = videos.get( open );
	dropPictures();
	byId( "video-there" ).hidden = !video;
	byId( "video-missing" ).hidden = Boolean( video );
	if ( !video ) return;
	byId( "video-title" ).textContent = titleOf( video );
	const slides = slidesOf( video );
	byId( "video-slides" ).replaceChildren( ...( slides ?? [] ).map( ( slide , at ) => {
		const card = byId( "card" ).content.firstElementChild.cloneNode( true );
		const picture = card.querySelector( "img" );
		shape( picture , slide );
		picture.dataset.file = slide.file;
		card.querySelector( "span" ).textContent = timeOf( slide );
		card.setAttribute( "aria-label" , host.text( "video.slide" , { number: at + 1 , time: timeOf( slide ) } ) );
		card.addEventListener( "click" , () => go( `/video/${video.id}/${at + 1}` ) );
		observer.observe( picture );
		return card;
	} ) );
	drawState( open );
	if ( slides?.length === 0 ) byId( "video-state-text" ).textContent = host.text( "video.none" );
}

byId( "video-back" ).addEventListener( "click" , () => go( "/" , { back: true } ) );
byId( "video-choose" ).addEventListener( "click" , () => choose( open ) );
byId( "video-find" ).addEventListener( "click" , () => {
	jobs.delete( open );
	find( open );
} );

async function remove( id ) {
	try {
		const { items: [ last ] } = await host.jobs( { doc: { collection: "videos" , id } , limit: 1 } );
		if ( [ "waiting" , "running" ].includes( last?.state ) ) await host.cancel( last.id );
		try {
			await host.docs.delete( "videos" , id );
		} catch ( error ) {
			// An earlier try may have worked, and only its answer was lost.
			if ( error.code !== "not_found" ) throw error;
		}
		if ( host.view === `/video/${id}` ) await go( "/" , { back: true } );
		else await show();
	} catch {
		tell( "message.not_deleted" , () => remove( id ) );
	}
}

byId( "video-delete" ).addEventListener( "click" , async () => {
	const id = open;
	const texts = { yes: host.text( "video.delete_yes" ) , no: host.text( "video.delete_no" ) };
	const isYes = await host.ask( host.text( "video.delete_question" ) , texts );
	// The answer can come after the person went somewhere else, and is not about that.
	if ( isYes && host.view === `/video/${id}` ) await remove( id );
} );

// One slide

async function drawSlide() {
	const slides = slidesOf( videos.get( open ) );
	const slide = slides[ number - 1 ];
	const picture = byId( "slide-picture" );
	dropPictures();
	byId( "slide-title" ).textContent = picture.alt = host.text( "video.slide" , { number , time: timeOf( slide ) } );
	byId( "slide-before" ).disabled = number === 1;
	byId( "slide-after" ).disabled = number === slides.length;
	picture.removeAttribute( "src" );
	shape( picture , slide );
	try {
		await load( picture , slide.file );
	} catch {
		tell( "message.not_shown" , show );
	}
}

// Back leads to all slides, however many were looked at.
const move = ( by ) => go( `/video/${open}/${number + by}` , { replace: true } );
byId( "slide-back" ).addEventListener( "click" , () => go( `/video/${open}` , { back: true } ) );
byId( "slide-before" ).addEventListener( "click" , () => move( -1 ) );
byId( "slide-after" ).addEventListener( "click" , () => move( 1 ) );
document.addEventListener( "keydown" , ( { key } ) => {
	if ( number === 0 ) return;
	if ( key === "ArrowLeft" && !byId( "slide-before" ).disabled ) move( -1 );
	if ( key === "ArrowRight" && !byId( "slide-after" ).disabled ) move( 1 );
} );

byId( "slide-save" ).addEventListener( "click" , async () => {
	const video = videos.get( open );
	const slide = slidesOf( video )[ number - 1 ];
	try {
		await host.saveFile( slide.file , `${titleOf( video )} ${number}.jpg` );
	} catch {
		tell( "message.not_saved" );
	}
} );

await host.ready;
byId( "message-close" ).setAttribute( "aria-label" , host.text( "message.close" ) );
byId( "slide-before" ).setAttribute( "aria-label" , host.text( "slide.before" ) );
byId( "slide-after" ).setAttribute( "aria-label" , host.text( "slide.after" ) );
host.on( "view" , show );
await show();
