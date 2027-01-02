// The little geometry that is needed: places on the globe in degrees, and a flat map in meters around one.

const EARTH = 6371008.8;
export const MILE = 1852;
const RAD = Math.PI / 180;

export const normal = ( degrees ) => ( degrees % 360 + 360 ) % 360;
// turned gives the shortest way from one direction to another, from -180 to 180.
export const turned = ( from , to ) => ( normal( to - from ) + 180 ) % 360 - 180;

export function distance( a , b ) {
	const [ lat , lon ] = [ ( b.lat - a.lat ) * RAD / 2 , ( b.lon - a.lon ) * RAD / 2 ];
	const part = Math.sin( lat ) ** 2 + Math.cos( a.lat * RAD ) * Math.cos( b.lat * RAD ) * Math.sin( lon ) ** 2;
	return 2 * EARTH * Math.asin( Math.min( 1 , Math.sqrt( part ) ) );
}

export function bearing( a , b ) {
	const lon = ( b.lon - a.lon ) * RAD;
	const y = Math.sin( lon ) * Math.cos( b.lat * RAD );
	const x = Math.cos( a.lat * RAD ) * Math.sin( b.lat * RAD ) - Math.sin( a.lat * RAD ) * Math.cos( b.lat * RAD ) * Math.cos( lon );
	return normal( Math.atan2( y , x ) / RAD );
}

// move gives the place that many meters away in a direction.
export function move( from , degrees , meters ) {
	const angle = meters / EARTH;
	const [ lat , way ] = [ from.lat * RAD , degrees * RAD ];
	const end = Math.asin( Math.sin( lat ) * Math.cos( angle ) + Math.cos( lat ) * Math.sin( angle ) * Math.cos( way ) );
	const lon = from.lon * RAD + Math.atan2( Math.sin( way ) * Math.sin( angle ) * Math.cos( lat ) , Math.cos( angle ) - Math.sin( lat ) * Math.sin( end ) );
	return { lat: end / RAD , lon: normal( lon / RAD + 180 ) - 180 };
}

// flatten gives a place in meters east and north of a middle, true in distance and direction from it.
export function flatten( middle , place ) {
	const away = distance( middle , place );
	const way = bearing( middle , place ) * RAD;
	return { x: away * Math.sin( way ) , y: away * Math.cos( way ) };
}
