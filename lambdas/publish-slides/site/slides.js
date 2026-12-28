// The keys of the page: arrows, page up and down, space, home and end go from slide to slide.
const slides = [ ...document.querySelectorAll( "figure" ) ];
const STEPS = { ArrowRight: 1 , ArrowDown: 1 , PageDown: 1 , " ": 1 , ArrowLeft: -1 , ArrowUp: -1 , PageUp: -1 };

// shown is the slide with the keyboard on it, or else the first one that is not above the window.
function shown() {
	const focused = slides.indexOf( document.activeElement?.closest( "figure" ) );
	if ( focused >= 0 ) return focused;
	const below = slides.findIndex( ( slide ) => slide.getBoundingClientRect().bottom > innerHeight / 3 );
	return below < 0 ? slides.length - 1 : below;
}

function show( at ) {
	const slide = slides[ Math.min( slides.length - 1 , Math.max( 0 , at ) ) ];
	slide.focus( { preventScroll: true } );
	slide.scrollIntoView( { block: "start" } );
	history.replaceState( null , "" , `#${slide.id}` );
}

addEventListener( "keydown" , ( event ) => {
	if ( event.ctrlKey || event.metaKey || event.altKey || !slides.length ) return;
	const step = event.key === " " && event.shiftKey ? -1 : STEPS[ event.key ];
	if ( step ) {
		// Before any slide has the keyboard, the first press goes to the one that is there.
		const isIn = slides.includes( document.activeElement?.closest( "figure" ) );
		show( isIn || scrollY > 0 ? shown() + step : 0 );
	} else if ( event.key === "Home" ) {
		show( 0 );
	} else if ( event.key === "End" ) {
		show( slides.length - 1 );
	} else {
		return;
	}
	event.preventDefault();
});
