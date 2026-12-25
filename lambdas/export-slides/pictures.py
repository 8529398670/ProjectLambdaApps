"""Cuts the pictures of the slides, and tells where each one goes on a page."""

import math
from dataclasses import dataclass

from PIL import Image

from host import Failure

# A crop has to keep at least this much of each side.
LEAST = 0.05

# The pages in the units of the file formats: 914400 to an inch, 12700 to a point. A4 and letter lie
# on their long side.
PAGES = {
	"16:9": ( 12192000 , 6858000 ) ,
	"4:3": ( 9144000 , 6858000 ) ,
	"a4": ( 10692000 , 7560000 ) ,
	"letter": ( 10058400 , 7772400 ) ,
}

# The width of a page with the shape of the picture, and the sizes that PowerPoint takes.
WIDE = 12192000
SMALLEST , LARGEST = 914400 , 51206400

# JPEG quality of a picture that is cut or has to be made again.
QUALITY = 95

# Shapes this close to each other are the same, and the picture fills the page.
SAME_SHAPE = 0.01


@dataclass
class Picture:
	"""A JPEG on the disk that goes onto a page."""

	path: str
	width: int
	height: int
	is_gray: bool


def number_of( value ):
	return isinstance( value , ( int , float ) ) and not isinstance( value , bool ) and math.isfinite( value )


def read_crop( crop ):
	"""Gives the left, top, right and bottom of a crop as parts of the picture, cut to it, or None if
	it is not a crop that can be used."""
	if not isinstance( crop , dict ):
		return None
	values = [ crop.get( name ) for name in ( "left" , "top" , "width" , "height" ) ]
	if not all( number_of( value ) for value in values ):
		return None
	left , top , width , height = values
	box = [ min( 1.0 , max( 0.0 , float( part ) ) ) for part in ( left , top , left + width , top + height ) ]
	if box[ 2 ] - box[ 0 ] < LEAST or box[ 3 ] - box[ 1 ] < LEAST:
		return None
	return box


def pixels_of( box , width , height ):
	"""The crop in pixels, on even coordinates."""

	def even( part , limit ):
		return min( limit , max( 0 , round( part * limit / 2 ) * 2 ) )

	left , top = even( box[ 0 ] , width ) , even( box[ 1 ] , height )
	left , top = min( left , max( 0 , width - 2 ) ) , min( top , max( 0 , height - 2 ) )
	right , bottom = even( box[ 2 ] , width ) , even( box[ 3 ] , height )
	return left , top , min( width , max( left + 2 , right ) ) , min( height , max( top + 2 , bottom ) )


def prepare( source , target , box ):
	"""Gives the picture for a page. A JPEG with no crop is used as it is, and anything else is written
	to `target`."""
	try:
		with Image.open( source ) as image:
			width , height = image.size
			cut = pixels_of( box , width , height ) if box else None
			if cut == ( 0 , 0 , width , height ):
				cut = None
			if cut is None and image.format == "JPEG" and image.mode in ( "RGB" , "L" ):
				return Picture( source , width , height , image.mode == "L" )
			image = image.convert( "RGB" )
			if cut:
				image = image.crop( cut )
			image.save( target , "JPEG" , quality=QUALITY , subsampling=0 )
			return Picture( target , image.width , image.height , False )
	except ( OSError , Image.DecompressionBombError , ValueError ):
		raise Failure( 400 , "bad_picture" , "A picture of a slide cannot be read." ) from None


def fit( width , height , page_width , page_height ):
	"""Gives where the picture goes on the page, from the top left: filling it if the shape is the same,
	and else inside it, in the middle, and not stretched."""
	shape , page_shape = width / height , page_width / page_height
	if abs( shape - page_shape ) / page_shape <= SAME_SHAPE:
		return 0 , 0 , page_width , page_height
	if shape > page_shape:
		inside = page_width / shape
		return 0 , ( page_height - inside ) / 2 , page_width , inside
	inside = page_height * shape
	return ( page_width - inside ) / 2 , 0 , inside , page_height


def page_of( size , picture ):
	"""Gives the width and the height of the pages, in the units of the file formats."""
	if size in PAGES:
		return PAGES[ size ]
	height = round( WIDE * picture.height / picture.width )
	return WIDE , min( LARGEST , max( SMALLEST , height ) )
