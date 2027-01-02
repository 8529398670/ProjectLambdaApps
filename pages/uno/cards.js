// The cards, each drawn once as an SVG <symbol> and used wherever it lies. Every color has a shape of
// its own too, so nobody has to tell the colors apart. The paints are in style.css.

export const COLORS = [ "R" , "Y" , "G" , "B" ];
const SIGNS = [ ..."0123456789SVD" ];
const FONT = "ui-rounded, 'SF Pro Rounded', 'Arial Rounded MT Bold', system-ui, sans-serif";

export const isWild = ( card ) => card === "W" || card === "F";

// nameOf gives "Red 7", "Green skip" or "Wild".
export function nameOf( card ) {
	if ( isWild( card ) ) return host.text( `card.${card}` );
	const sign = /\d/.test( card[ 1 ] ) ? card[ 1 ] : host.text( `card.${card[ 1 ]}` );
	return capital( host.text( "card.name" , { color: host.text( `color.${card[ 0 ]}` ) , sign } ) );
}

export const capital = ( text ) => text.charAt( 0 ).toLocaleUpperCase() + text.slice( 1 );

function svg( name , attributes = {} , ...children ) {
	const element = document.createElementNS( "http://www.w3.org/2000/svg" , name );
	for ( const [ key , value ] of Object.entries( attributes ) ) element.setAttribute( key , value );
	element.append( ...children );
	return element;
}

const textOf = ( value , x , y , size , fill ) => svg( "text" , { x , y , fill , "font-family": FONT , "font-weight": 800 , "font-size": size , "text-anchor": "middle" } , value );

// A triangle, a star, a diamond and a circle.
function shape( color , x , y , r , fill ) {
	if ( color === "B" ) return svg( "circle" , { cx: x , cy: y , r: r * 0.86 , fill } );
	const star = Array.from( { length: 10 } , ( _ , at ) => {
		const reach = at % 2 ? 0.46 : 1.05;
		return [ Math.sin( at * Math.PI / 5 ) * reach , -Math.cos( at * Math.PI / 5 ) * reach ];
	});
	const corners = { R: [ [ 0 , -0.95 ] , [ 0.98 , 0.75 ] , [ -0.98 , 0.75 ] ] , G: [ [ 0 , -1 ] , [ 0.85 , 0 ] , [ 0 , 1 ] , [ -0.85 , 0 ] ] , Y: star }[ color ];
	return svg( "polygon" , { points: corners.map( ( [ a , b ] ) => `${( x + a * r ).toFixed( 1 )},${( y + b * r ).toFixed( 1 )}` ).join( " " ) , fill } );
}

// The picture of a sign, about 2 * r wide.
function signOf( sign , x , y , r , ink ) {
	const line = { fill: "none" , stroke: ink , "stroke-width": r * 0.26 , "stroke-linecap": "round" , "stroke-linejoin": "round" };
	if ( sign === "S" ) {
		const d = r * 0.8 * Math.SQRT1_2;
		return svg( "g" , {} , svg( "circle" , { cx: x , cy: y , r: r * 0.8 , ...line } ) , svg( "line" , { x1: x - d , y1: y + d , x2: x + d , y2: y - d , ...line } ) );
	}
	if ( sign === "V" ) {
		const arrow = ( side ) => {
			const [ at , tip ] = [ y + side * r * 0.42 , x - side * r * 0.85 ];
			const back = tip + side * r * 0.4;
			return svg( "path" , { d: `M${x + side * r * 0.85} ${at}H${tip}M${back} ${at - r * 0.38}L${tip} ${at}L${back} ${at + r * 0.38}` , ...line } );
		};
		return svg( "g" , {} , arrow( -1 ) , arrow( 1 ) );
	}
	const word = { D: "+2" , F: "+4" }[ sign ];
	const size = r * ( word ? 1.35 : 1.75 );
	const parts = [ textOf( word ?? sign , x , y + size * 0.36 , size , ink ) ];
	// A 6 and a 9 have a line below, so that nobody takes one for the other.
	if ( sign === "6" || sign === "9" ) parts.push( svg( "rect" , { x: x - r * 0.42 , y: y + r * 0.8 , width: r * 0.84 , height: r * 0.13 , rx: r * 0.06 , fill: ink } ) );
	return svg( "g" , {} , ...parts );
}

const symbol = ( id , ...children ) => svg( "symbol" , { id: `card-${id}` , viewBox: "0 0 250 350" } , ...children );
const stock = ( fill ) => svg( "rect" , { x: 2 , y: 2 , width: 246 , height: 346 , rx: 22 , fill , stroke: "var( --card-edge )" , "stroke-width": 4 } );
const paint = ( color , more = "" ) => `var( --card-${color}${more} )`;

// The name of a card at its foot, never wider than the card.
function wordOf( sign , ink ) {
	const value = host.text( `word.${sign}` );
	const word = textOf( value , 125 , 276 , Math.min( 42 , 270 / Math.max( 1 , value.length ) ) , ink );
	word.setAttribute( "letter-spacing" , 1 );
	return word;
}

// A number lies on its color. The others are pale with a rim, so they stand apart.
function colored( color , sign ) {
	const [ main , ink , over ] = [ paint( color ) , paint( color , "-ink" ) , paint( color , "-on" ) ];
	if ( !/\d/.test( sign ) ) {
		return symbol( color + sign , stock( "var( --card-paper )" ),
			svg( "rect" , { x: 13 , y: 13 , width: 224 , height: 324 , rx: 14 , fill: "none" , stroke: main , "stroke-width": 16 } ),
			signOf( sign , 125 , 152 , sign === "D" ? 82 : 62 , ink ) , wordOf( sign , ink ),
			signOf( sign , 50 , 50 , 22 , ink ) , shape( color , 50 , 90 , 13 , main ) , shape( color , 202 , 50 , 13 , main ) );
	}
	const corner = () => [ signOf( sign , 38 , 42 , 25 , over ) , shape( color , 38 , 90 , 13 , over ) ];
	return symbol( color + sign , stock( main ),
		svg( "circle" , { cx: 125 , cy: 175 , r: 84 , fill: "var( --card-paper )" } ) , signOf( sign , 125 , 175 , 62 , ink ),
		svg( "g" , {} , ...corner() ) , svg( "g" , { transform: "rotate(180 125 175)" } , ...corner() ) );
}

// The four colors around a point, each in its corner.
const tiles = ( x , y , w , h , r ) => [ [ "R" , 1 , 1 ] , [ "Y" , -1 , 1 ] , [ "B" , 1 , -1 ] , [ "G" , -1 , -1 ] ].map( ( [ color , across , down ] ) => svg( "path" , {
	d: `M0 0H${-w}V${r - h}a${r} ${r} 0 0 1 ${r} ${-r}H0Z` , transform: `translate(${x} ${y}) scale(${across} ${down})` , fill: paint( color ),
}));

function wild( card ) {
	const ink = "var( --card-night )";
	const middle = card === "F" ? signOf( "F" , 125 , 152 , 82 , ink ) : svg( "g" , {} , ...tiles( 125 , 152 , 56 , 56 , 24 ) );
	return symbol( card , stock( "var( --card-paper )" ) , ...tiles( 125 , 175 , 121 , 171 , 20 ),
		svg( "rect" , { x: 21 , y: 21 , width: 208 , height: 308 , rx: 9 , fill: "var( --card-paper )" } ),
		middle , wordOf( card , ink ) , ...card === "F" ? [ signOf( "F" , 52 , 52 , 21 , ink ) ] : [ textOf( "W" , 50 , 62 , 30 , ink ) ] );
}

// draw puts all of them into the page, out of sight. The texts have to be there first.
export function draw() {
	const sprite = svg( "svg" , { width: 0 , height: 0 , "aria-hidden": "true" , class: "sprite" } );
	sprite.append( wild( "W" ) , wild( "F" ) , ...COLORS.flatMap( ( color ) => SIGNS.map( ( sign ) => colored( color , sign ) ) ),
		symbol( "back" , stock( "var( --card-night )" ) , ...tiles( 125 , 175 , 62 , 62 , 26 ) , svg( "circle" , { cx: 125 , cy: 175 , r: 34 , fill: "var( --card-paper )" } ) ),
		...COLORS.map( ( color ) => svg( "symbol" , { id: `shape-${color}` , viewBox: "-50 -50 100 100" } , shape( color , 0 , 0 , 44 , "currentColor" ) ) ) );
	document.body.append( sprite );
}

const use = ( id , viewBox ) => svg( "svg" , { viewBox , "aria-hidden": "true" , focusable: "false" } , svg( "use" , { href: `#${id}` } ) );

// picture gives a card, or its back without one.
export const picture = ( card ) => use( card ? `card-${card}` : "card-back" , "0 0 250 350" );
export const shapeOf = ( color ) => use( `shape-${color}` , "0 0 100 100" );
