// The one rectangle that every slide of a video shows. It is saved with the video in parts of the
// width and height of a picture, and the pictures themselves stay as they are.

// The smallest one, in each direction. The lambda takes no smaller one either.
const LEAST = 0.05;
// A new box that is smaller than this was a slip of the finger.
const SLIP = 0.1;
const NAMES = [ "left" , "top" , "width" , "height" ];
const WHOLE = { left: 0 , top: 0 , width: 1 , height: 1 };

// How near to a border something is that takes hold of it, in pixels.
const NEAR = { mouse: 10 , touch: 22 };
// What moves less than this was only a press.
const STILL = 4;
// How much one press of an arrow key does, and how long after the last one it is saved.
const STEP = 0.01;
const QUIET = 500;

const limit = ( value , least , most ) => Math.min( Math.max( value , least ) , most );
const round = ( value ) => Math.round( value * 10_000 ) / 10_000;
const percent = ( value ) => String( Math.round( value * 1000 ) / 10 );

// cropOf reads one from a doc, and gives null for the whole picture and for what is none.
export function cropOf( value ) {
	if ( !NAMES.every( ( name ) => Number.isFinite( value?.[ name ] ) ) ) return null;
	const [ left , top ] = [ limit( value.left , 0 , 1 ) , limit( value.top , 0 , 1 ) ];
	const width = round( limit( value.left + value.width , 0 , 1 ) - left );
	const height = round( limit( value.top + value.height , 0 , 1 ) - top );
	if ( width < LEAST || height < LEAST || width === 1 && height === 1 ) return null;
	return { left: round( left ) , top: round( top ) , width , height };
}

export function shapeOf( slide ) {
	return { width: Number( slide.width ) || 16 , height: Number( slide.height ) || 9 };
}

// showPart lets an element show only that part of the picture in it.
export function showPart( part , slide , crop ) {
	const { width , height } = shapeOf( slide );
	const box = crop ?? WHOLE;
	const picture = part.querySelector( "img" );
	part.style.aspectRatio = `${width * box.width} / ${height * box.height}`;
	part.style.setProperty( "--part-width" , `${Math.round( width * box.width )}px` );
	Object.assign( picture.style , {
		width: `${100 / box.width}%` , height: `${100 / box.height}%`,
		left: `${-100 * box.left / box.width}%` , top: `${-100 * box.top / box.height}%`,
	});
}

// cut gives that part of a picture as a new one.
export async function cut( blob , crop ) {
	const picture = await createImageBitmap( blob );
	const canvas = document.createElement( "canvas" );
	canvas.width = Math.max( 1 , Math.round( picture.width * crop.width ) );
	canvas.height = Math.max( 1 , Math.round( picture.height * crop.height ) );
	canvas.getContext( "2d" ).drawImage( picture , -Math.round( picture.width * crop.left ) , -Math.round( picture.height * crop.top ) );
	picture.close();
	return new Promise( ( resolve , reject ) => {
		canvas.toBlob( ( made ) => { if ( made ) resolve( made ); else reject( new Error( "The picture was not cut." ) ); } , "image/jpeg" , 0.95 );
	});
}

// stageOf makes the place where a crop is drawn, moved and typed. onCrop gets each new one once
// the person is done with it, and null for the whole picture.
export function stageOf( { stage , box , fields , onCrop , onKeys } ) {
	let now = { ...WHOLE };
	let timer = 0;
	let isDisabled = false;
	// Whether a field has been typed in since it was entered, and not left yet.
	let isTyping = false;
	// The pointer that draws: what it does, where it began, and how the box was then.
	let drag = null;

	function draw() {
		for ( const name of NAMES ) {
			box.style[ name ] = `${now[ name ] * 100}%`;
			// What someone is typing stays as it is.
			if ( document.activeElement !== fields[ name ] ) fields[ name ].value = percent( now[ name ] );
		}
	}

	function done() {
		clearTimeout( timer );
		timer = 0;
		onCrop( cropOf( now ) );
	}

	// put keeps the box inside the picture. The place wins over the size.
	function put( { left , top , width , height } ) {
		const at = { left: limit( left , 0 , 1 - LEAST ) , top: limit( top , 0 , 1 - LEAST ) };
		now = { ...at , width: limit( width , LEAST , 1 - at.left ) , height: limit( height , LEAST , 1 - at.top ) };
		for ( const name of NAMES ) now[ name ] = round( now[ name ] );
		draw();
	}

	const moveTo = ( from , x , y ) => put( { ...from , left: limit( from.left + x , 0 , 1 - from.width ) , top: limit( from.top + y , 0 , 1 - from.height ) } );

	// between makes the box between two corners. One that would be too small grows away from the
	// first one, or back over it at the border of the picture.
	function between( first , second ) {
		const side = ( from , to ) => {
			const size = Math.max( Math.abs( to - from ) , LEAST );
			return [ limit( to < from ? from - size : from , 0 , 1 - size ) , size ];
		};
		const [ [ left , width ] , [ top , height ] ] = [ side( first.x , second.x ) , side( first.y , second.y ) ];
		put( { left , top , width , height } );
	}

	const pointOf = ( event ) => {
		const place = stage.getBoundingClientRect();
		return { x: limit( ( event.clientX - place.left ) / place.width , 0 , 1 ) , y: limit( ( event.clientY - place.top ) / place.height , 0 , 1 ) , place };
	};

	// workAt says what a pointer would do there: move the box, draw a new one, or pull at the
	// borders that it is near to.
	function workAt( event ) {
		const { x , y , place } = pointOf( event );
		const near = NEAR[ event.pointerType ] ?? NEAR.mouse;
		const [ right , bottom ] = [ now.left + now.width , now.top + now.height ];
		// Inside a small box there is still room to take hold of the box itself.
		const holds = ( at , border , isEnd , size , length ) => {
			const inward = ( isEnd ? border - at : at - border ) * length;
			return inward <= 0 ? -inward <= near : inward <= Math.min( near , size * length / 3 );
		};
		const [ alongX , alongY ] = [ near / place.width , near / place.height ];
		const isBeside = y >= now.top - alongY && y <= bottom + alongY;
		const isAbove = x >= now.left - alongX && x <= right + alongX;
		const pulls = {
			left: isBeside && holds( x , now.left , false , now.width , place.width ),
			right: isBeside && holds( x , right , true , now.width , place.width ),
			top: isAbove && holds( y , now.top , false , now.height , place.height ),
			bottom: isAbove && holds( y , bottom , true , now.height , place.height ),
		};
		if ( Object.values( pulls ).includes( true ) ) return { kind: "pull" , pulls };
		const isInside = x > now.left && x < right && y > now.top && y < bottom;
		// The whole picture cannot be moved, so a new box begins there.
		return { kind: isInside && cropOf( now ) ? "move" : "draw" };
	}

	function cursorOf( { kind , pulls } ) {
		if ( kind !== "pull" ) return kind === "move" ? "move" : "crosshair";
		const [ across , down ] = [ pulls.left || pulls.right , pulls.top || pulls.bottom ];
		if ( across && down ) return pulls.left === pulls.top ? "nwse-resize" : "nesw-resize";
		return across ? "ew-resize" : "ns-resize";
	}

	function pull( { pulls , box: from } , { x , y } ) {
		const [ right , bottom ] = [ from.left + from.width , from.top + from.height ];
		const left = pulls.left ? limit( x , 0 , right - LEAST ) : from.left;
		const top = pulls.top ? limit( y , 0 , bottom - LEAST ) : from.top;
		const width = ( pulls.right && !pulls.left ? Math.max( x , left + LEAST ) : right ) - left;
		const height = ( pulls.bottom && !pulls.top ? Math.max( y , top + LEAST ) : bottom ) - top;
		put( { left , top , width , height } );
	}

	stage.addEventListener( "pointerdown" , ( event ) => {
		if ( isDisabled || drag || event.button !== 0 ) return;
		event.preventDefault();
		box.focus( { preventScroll: true } );
		stage.setPointerCapture( event.pointerId );
		drag = { ...workAt( event ) , id: event.pointerId , from: pointOf( event ) , at: [ event.clientX , event.clientY ] , box: now , hasMoved: false };
	});
	stage.addEventListener( "pointermove" , ( event ) => {
		if ( isDisabled ) return;
		if ( !drag ) {
			stage.style.cursor = cursorOf( workAt( event ) );
			return;
		}
		if ( event.pointerId !== drag.id ) return;
		if ( !drag.hasMoved && Math.hypot( event.clientX - drag.at[ 0 ] , event.clientY - drag.at[ 1 ] ) < STILL ) return;
		drag.hasMoved = true;
		const point = pointOf( event );
		if ( drag.kind === "move" ) moveTo( drag.box , point.x - drag.from.x , point.y - drag.from.y );
		else if ( drag.kind === "pull" ) pull( drag , point );
		else between( drag.from , point );
	});
	const end = ( { pointerId } , isDone ) => {
		if ( pointerId !== drag?.id ) return;
		const { hasMoved , kind , box: before } = drag;
		const isSlip = kind === "draw" && ( now.width < SLIP || now.height < SLIP );
		drag = null;
		if ( !hasMoved ) return;
		if ( isDone && !isSlip ) return done();
		now = before;
		draw();
	};
	stage.addEventListener( "pointerup" , ( event ) => end( event , true ) );
	stage.addEventListener( "pointercancel" , ( event ) => end( event , false ) );

	const ARROWS = { ArrowLeft: [ -STEP , 0 ] , ArrowRight: [ STEP , 0 ] , ArrowUp: [ 0 , -STEP ] , ArrowDown: [ 0 , STEP ] };
	box.addEventListener( "keydown" , ( event ) => {
		if ( !Object.hasOwn( ARROWS , event.key ) || event.ctrlKey || event.metaKey || event.altKey ) return;
		event.preventDefault();
		event.stopPropagation();
		if ( isDisabled || drag ) return;
		const [ x , y ] = ARROWS[ event.key ];
		if ( event.shiftKey ) put( { ...now , width: now.width + x , height: now.height + y } );
		else moveTo( now , x , y );
		clearTimeout( timer );
		timer = setTimeout( () => {
			done();
			onKeys( Object.fromEntries( NAMES.map( ( name ) => [ name , percent( now[ name ] ) ] ) ) );
		} , QUIET );
	});

	for ( const name of NAMES ) {
		// Every key counts from how the box was before, so a wrong one shrinks nothing for good.
		let before = now;
		const read = () => {
			const value = fields[ name ].valueAsNumber / 100;
			if ( Number.isFinite( value ) ) put( { ...before , [ name ]: value } );
		};
		fields[ name ].addEventListener( "focus" , () => { before = now; } );
		fields[ name ].addEventListener( "input" , () => { isTyping = true; read(); } );
		// What does not fit was cut to size, and the field shows that once it is left.
		fields[ name ].addEventListener( "change" , () => {
			isTyping = false;
			read();
			before = now;
			fields[ name ].value = percent( now[ name ] );
			done();
		});
	}

	return {
		// show takes what is saved, but not while the person changes it with a pointer, the keys or a field.
		show( crop ) {
			if ( drag || timer || isTyping ) return;
			now = { ...crop ?? WHOLE };
			draw();
		},
		// use is for a button that gives a crop, or null for the whole picture.
		use( crop ) {
			now = { ...crop ?? WHOLE };
			draw();
			done();
		},
		// finish saves what the keys have changed just now.
		finish() {
			if ( timer ) done();
		},
		set disabled( value ) {
			isDisabled = value;
			box.setAttribute( "aria-disabled" , String( value ) );
			stage.classList.toggle( "is-disabled" , value );
			for ( const name of NAMES ) fields[ name ].disabled = value;
		},
	};
}
