// The map: its tiles, the zones, and the aircraft, which move between two words of where they are.
import { move } from "./shared/places/place.js";

const TILES = "https://tiles.openfreemap.org/styles";
const STYLES = { light: "positron" , dark: "dark" };
const MILE = 1852;
// How often aircraft are drawn further on, in milliseconds, and until when that is no guess.
const STEP = 500;
const GUESSED = 30_000;
const NOTHING = { type: "FeatureCollection" , features: [] };
// A zone alone fills about half of the map.
const WIDER = 2;

const isCalm = () => matchMedia( "(prefers-reduced-motion: reduce)" ).matches;

// plane draws the sign of an aircraft that flies north.
function plane( fill , edge ) {
	const size = 64;
	const canvas = document.createElement( "canvas" );
	canvas.width = size;
	canvas.height = size;
	const context = canvas.getContext( "2d" );
	const half = [ [ 32 , 5 ] , [ 36 , 12 ] , [ 36 , 24 ] , [ 58 , 38 ] , [ 58 , 43 ] , [ 36 , 37 ] , [ 35 , 50 ] , [ 43 , 56 ] , [ 43 , 60 ] , [ 32 , 57 ] ];
	context.beginPath();
	for ( const [ x , y ] of [ ...half , ...half.toReversed().map( ( [ x , y ] ) => [ size - x , y ] ) ] ) context.lineTo( x , y );
	context.closePath();
	context.lineJoin = "round";
	context.lineWidth = 5;
	context.strokeStyle = edge;
	context.stroke();
	context.fillStyle = fill;
	context.fill();
	return context.getImageData( 0 , 0 , size , size );
}

const circle = ( zone ) => {
	const ring = Array.from( { length: 73 } , ( _ , at ) => move( zone , -at * 5 , zone.radius ) );
	// A circle over the edge of the map goes on beyond it.
	const points = ring.map( ( { lat , lon } ) => [ lon - zone.lon > 180 ? lon - 360 : lon - zone.lon < -180 ? lon + 360 : lon , lat ] );
	return { type: "Feature" , properties: { is_on: zone.is_on , is_draft: zone.isDraft === true } , geometry: { type: "Polygon" , coordinates: [ points ] } };
};

// startMap gives the map, or null where the browser cannot draw one.
export async function startMap( { text , onPress , onAircraft } ) {
	// The page may start a worker only from a blob.
	const answer = await fetch( "vendor/maplibre-gl-csp-worker.js" );
	maplibregl.setWorkerUrl( URL.createObjectURL( new Blob( [ await answer.text() ] , { type: "text/javascript" } ) ) );
	const styleOf = () => `${TILES}/${STYLES[ host.theme.mode ] ?? STYLES.light}`;
	const plain = () => ( { version: 8 , sources: {} , layers: [ { id: "ground" , type: "background" , paint: { "background-color": host.theme.colors.background } } ] } );
	const loadStyle = async () => {
		try {
			const answer = await fetch( styleOf() );
			if ( answer.ok ) return await answer.json();
		} catch { /* Zones and aircraft are drawn on a plain ground. */ }
		return plain();
	};
	let map;
	try {
		map = new maplibregl.Map( {
			container: "map",
			style: await loadStyle(),
			center: [ 0 , 25 ],
			zoom: 1,
			maxZoom: 16,
			attributionControl: false,
			dragRotate: false,
			pitchWithRotate: false,
			touchPitch: false,
			fadeDuration: isCalm() ? 0 : 200,
			locale: { "Map.Title": text( "map.title" ) , "NavigationControl.ZoomIn": text( "map.zoom_in" ) , "NavigationControl.ZoomOut": text( "map.zoom_out" ) , "AttributionControl.ToggleAttribution": text( "map.credit" ) },
		});
	} catch {
		return null;
	}
	map.touchZoomRotate.disableRotation();
	map.keyboard.disableRotation();
	map.addControl( new maplibregl.NavigationControl( { showCompass: false } ) , "top-right" );
	map.addControl( new maplibregl.AttributionControl( { compact: true , customAttribution: `${text( "map.aircraft" )} <a href="https://adsb.fi" target="_blank">adsb.fi</a>` } ) , "bottom-right" );
	// A tile that is missing is no reason to say something.
	map.on( "error" , () => {} );

	let zones = [];
	let aircraft = [];
	let coming = new Set();

	const features = () => {
		const now = Date.now();
		return aircraft.filter( ( { at } ) => now - at < GUESSED ).map( ( one ) => {
			const ahead = isCalm() ? 0 : Math.max( 0 , now - one.at ) / 1000;
			const { lat , lon } = one.knots && one.track !== null ? move( one , one.track , one.knots * MILE / 3600 * ahead ) : one;
			return { type: "Feature" , properties: { hex: one.hex , name: one.name , track: one.track ?? 0 , icon: coming.has( one.hex ) ? "coming" : "plane" } , geometry: { type: "Point" , coordinates: [ lon , lat ] } };
		});
	};
	const { dataset } = map.getContainer();
	const draw = () => {
		dataset.zones = zones.length;
		dataset.aircraft = aircraft.map( ( { hex } ) => hex ).join( " " );
		map.getSource( "zones" )?.setData( { type: "FeatureCollection" , features: zones.map( circle ) } );
		map.getSource( "aircraft" )?.setData( { type: "FeatureCollection" , features: features() } );
	};
	// Each style begins with nothing of this page.
	const dress = () => {
		const { colors } = host.theme;
		map.addImage( "plane" , plane( colors.text , colors.surface ) , { pixelRatio: 2.4 } );
		map.addImage( "coming" , plane( colors.danger , colors.surface ) , { pixelRatio: 2 } );
		map.addSource( "zones" , { type: "geojson" , data: NOTHING } );
		map.addSource( "aircraft" , { type: "geojson" , data: NOTHING } );
		map.addLayer( { id: "zones" , type: "fill" , source: "zones" , paint: { "fill-color": colors.accent , "fill-opacity": [ "case" , [ "get" , "is_on" ] , 0.18 , 0.05 ] } } );
		map.addLayer( { id: "edges" , type: "line" , source: "zones" , paint: { "line-color": colors.accent , "line-width": [ "case" , [ "get" , "is_draft" ] , 4 , 2 ] , "line-opacity": [ "case" , [ "get" , "is_on" ] , 1 , 0.5 ] } } );
		const hasLetters = Boolean( map.getStyle().glyphs );
		map.addLayer( {
			id: "aircraft",
			type: "symbol",
			source: "aircraft",
			layout: {
				"icon-image": [ "get" , "icon" ],
				"icon-rotate": [ "get" , "track" ],
				"icon-rotation-alignment": "map",
				"icon-allow-overlap": true,
				"icon-ignore-placement": true,
				...hasLetters && { "text-field": [ "step" , [ "zoom" ] , "" , 8 , [ "get" , "name" ] ] , "text-font": [ "Noto Sans Regular" ] , "text-size": 12 , "text-offset": [ 0 , 1.6 ] , "text-anchor": "top" , "text-optional": true },
			},
			paint: hasLetters ? { "text-color": colors.text , "text-halo-color": colors.surface , "text-halo-width": 1.5 } : {},
		});
		draw();
	};
	map.on( "style.load" , dress );
	map.on( "click" , ( event ) => {
		const [ hit ] = map.getLayer( "aircraft" ) ? map.queryRenderedFeatures( [ [ event.point.x - 12 , event.point.y - 12 ] , [ event.point.x + 12 , event.point.y + 12 ] ] , { layers: [ "aircraft" ] } ) : [];
		const { lat , lng } = event.lngLat.wrap();
		if ( onPress( { lat , lon: lng } ) || !hit ) return;
		const one = aircraft.find( ( { hex } ) => hex === hit.properties.hex );
		if ( one ) new maplibregl.Popup( { closeButton: false , maxWidth: "16rem" } ).setLngLat( hit.geometry.coordinates ).setDOMContent( onAircraft( one ) ).addTo( map );
	});
	setInterval( () => { if ( aircraft.length > 0 && !document.hidden && !isCalm() ) draw(); } , STEP );

	return {
		setZones( all ) {
			zones = all;
			draw();
		},
		setAircraft( all , hexes ) {
			aircraft = all;
			coming = new Set( hexes );
			draw();
		},
		async setTheme() {
			map.setStyle( await loadStyle() , { diff: false } );
		},
		// show brings zones into view, each with some of what is around it.
		show( all ) {
			if ( all.length === 0 ) return;
			const bounds = new maplibregl.LngLatBounds();
			for ( const zone of all ) for ( const way of [ 45 , 225 ] ) {
				const { lat , lon } = move( zone , way , zone.radius * WIDER * Math.SQRT2 );
				bounds.extend( [ lon , lat ] );
			}
			map.fitBounds( bounds , { maxZoom: 14 , animate: !isCalm() , duration: 700 } );
		},
		middle() {
			const { lat , lng } = map.getCenter().wrap();
			return { lat , lon: lng };
		},
		zoomIn: () => map.zoomIn(),
		zoomOut: () => map.zoomOut(),
		resize: () => map.resize(),
	};
}
