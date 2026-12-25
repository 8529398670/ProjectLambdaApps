"""Finds the one rectangle that the slides take up in the video, with no pane for the speaker beside
them and no backdrop around them. It uses where the pictures of the slides differ from each other,
how often each place of the video moved, and the straight edge where a slide meets its backdrop.
The numbers come from the app VideoToSlides, which does the same with pictures from files."""

import numpy as np

# The pictures are this wide, at most this many of them are used, and the video map has this many
# cells across and down. A cell holds how often its busiest pixel moved.
WIDTH = 640
MOST_PICTURES = 60
COLUMNS , ROWS = 64 , 36

# What moves in at least this part of the frames is the speaker. The whole rectangle around each
# moving part is the speaker's, and it is grown by this many pixels of a picture.
CAM_OFTEN = 0.15
CAM_GROW = 6

# A pixel belongs to the slides when its value varies by more than this over the pictures. The
# backdrop never varies, and noise of the video stays far below.
CHANGE = 40

# Fewer changing pixels than this part of the picture: the slides are too alike to find a box.
LEAST_CONTENT = 0.005

# This part of the changing pixels is left out at each end when they are boxed, so that a cursor
# far from the slide does not count.
TRIM = 0.005

# Past the first border found, a further one is looked for in this part of the picture. It is the
# top of a bar that is on every slide, not its bottom.
LOOK_FURTHER = 0.1

# A step of more than this between two lines of pixels, along at least this part of the box, is the
# border of the slide, if the line beyond it has less than this part of changing pixels. A border
# never has slide beyond it, and a rule inside the slide can.
EDGE_STEP = 10
EDGE_SPAN = 0.8
EDGE_CLEAR = 0.01

# Strong edges on lines this close together are one blurred border.
EDGE_RUN = 2

# The search for a border stops at a line of which this part is the speaker.
CAM_BLOCK = 0.1

# A speaker on the slide is cut away by shrinking one side, but only while this part of what
# changes survives. Sides that keep this part of what the best one keeps count as equal, and the
# one that loses the least area wins.
KEEP = 0.6
KEEP_SLACK = 0.98

# A box smaller than this part of the picture is no slide, and one larger is not worth a crop.
LEAST_AREA = 0.15
MOST_AREA = 0.97


def moving_boxes( moved , count ):
	"""Gives the rectangle in cells around each part that moves, as first and last row and column.
	Parts touch in a corner too."""
	rows , columns = moved.shape
	moving = moved >= CAM_OFTEN * count if count > 0 else np.zeros( moved.shape , dtype=bool )
	seen = np.zeros( moved.shape , dtype=bool )
	boxes = []
	for row , column in zip( *np.nonzero( moving ) ):
		if seen[ row , column ]:
			continue
		seen[ row , column ] = True
		stack , top , bottom , left , right = [ ( row , column ) ] , row , row , column , column
		while stack:
			at_row , at_column = stack.pop()
			top , bottom = min( top , at_row ) , max( bottom , at_row )
			left , right = min( left , at_column ) , max( right , at_column )
			for next_row in range( max( 0 , at_row - 1 ) , min( rows , at_row + 2 ) ):
				for next_column in range( max( 0 , at_column - 1 ) , min( columns , at_column + 2 ) ):
					if moving[ next_row , next_column ] and not seen[ next_row , next_column ]:
						seen[ next_row , next_column ] = True
						stack.append( ( next_row , next_column ) )
		boxes.append( ( top , bottom , left , right ) )
	return boxes


def speaker_mask( moved , count , shape ):
	"""Gives where the speaker is in a picture of this shape: the rectangle around each part that
	moves, a little grown. A rectangle grown by a square is the same as the mask grown by it."""
	height , width = shape
	mask = np.zeros( shape , dtype=bool )
	rows , columns = moved.shape
	for top , bottom , left , right in moving_boxes( moved , count ):
		# The pixels of a picture that lie in these cells.
		y0 , y1 = -( -top * height // rows ) , -( -( bottom + 1 ) * height // rows )
		x0 , x1 = -( -left * width // columns ) , -( -( right + 1 ) * width // columns )
		mask[ max( 0 , y0 - CAM_GROW ) : y1 + CAM_GROW , max( 0 , x0 - CAM_GROW ) : x1 + CAM_GROW ] = True
	return mask


def trimmed_extent( mass ):
	"""Gives the first index with mass and the one after the last, without the part of it that lies
	apart from the rest at each end. Mass that touches the middle is kept whole, so that the tops
	of the letters of a title stay."""
	total = np.cumsum( mass )
	low = int( np.searchsorted( total , total[ -1 ] * TRIM , side="left" ) )
	high = min( len( mass ) , int( np.searchsorted( total , total[ -1 ] * ( 1 - TRIM ) , side="left" ) ) + 1 )
	while low > 0 and mass[ low - 1 ] > 0:
		low -= 1
	while high < len( mass ) and mass[ high ] > 0:
		high += 1
	return low , high


def edge_strength( lines , speaker ):
	"""Gives for each line, from the second, how much of its length is a strong step from the line
	before. The speaker counts neither way."""
	step = np.abs( np.diff( lines , axis=0 ) ) > EDGE_STEP
	valid = ~( speaker[ 1: ] | speaker[ :-1 ] )
	strength = ( step & valid ).sum( axis=1 ) / np.maximum( 1 , valid.sum( axis=1 ) )
	return np.concatenate( [ [ 0.0 ] , strength ] )


def snap( median , speaker , content , start , end , span , size ):
	"""Grows the lines from start to end to the border of the slide: the first strong straight
	edge with no slide beyond it. From there it looks a little further for another, and takes the
	outermost. With none, the slide runs to the edge of the picture. Never into the speaker."""
	cut = speaker[ : , span ]
	strength = edge_strength( median[ : , span ] , cut )
	blocked = cut.mean( axis=1 ) > CAM_BLOCK
	filled = content[ : , span ].mean( axis=1 )
	window = max( 1 , round( LOOK_FURTHER * size ) )

	def grow( first , step ):
		"""Walks outwards from a line, and gives the last line inside the slide."""
		line , edge , last , limit = first , None , 0 , 0
		while 0 <= line + step < size and not blocked[ line + step ]:
			# Strength of a line is that of the step from the one before.
			boundary = max( line , line + step )
			if strength[ boundary ] >= EDGE_SPAN and filled[ line + step ] < EDGE_CLEAR:
				if edge is None:
					edge , limit = line , line + step * window
				elif abs( line - last ) > EDGE_RUN:
					edge = line
				# A border blurred over some lines is one, and its inner side is kept.
				last = line
			if edge is not None and ( line + step - limit ) * step > 0:
				break
			line += step
		return line if edge is None else edge

	return grow( start , -1 ) , grow( end - 1 , 1 ) + 1


def without_speaker( box , speaker , content ):
	"""Shrinks the box on one side until the speaker is outside it. Of the sides that keep nearly
	the most of the slide, the one that loses the least area wins. Gives the box, and whether the
	speaker is still inside."""
	x0 , y0 , x1 , y1 = box
	inside = speaker[ y0 : y1 , x0 : x1 ]
	if not inside.any():
		return box , False
	ys , xs = np.nonzero( inside )
	left , right , top , bottom = x0 + xs.min() , x0 + xs.max() + 1 , y0 + ys.min() , y0 + ys.max() + 1
	sides = [ ( x0 , y0 , left , y1 ) , ( right , y0 , x1 , y1 ) , ( x0 , y0 , x1 , top ) , ( x0 , bottom , x1 , y1 ) ]
	clear = [ ( a , b , c , d ) for a , b , c , d in sides if c - a >= 2 and d - b >= 2 and not speaker[ b : d , a : c ].any() ]
	kept = { side: int( content[ side[ 1 ] : side[ 3 ] , side[ 0 ] : side[ 2 ] ].sum() ) for side in clear }
	if not clear or max( kept.values() ) < KEEP * int( content[ y0 : y1 , x0 : x1 ].sum() ):
		return box , True
	near = [ side for side in clear if kept[ side ] >= KEEP_SLACK * max( kept.values() ) ]
	return max( near , key=lambda side: ( side[ 2 ] - side[ 0 ] ) * ( side[ 3 ] - side[ 1 ] ) ) , False


def find( pictures , moved , count ):
	"""Looks for the box of the slides in some gray pictures of one video, of the same size. `moved`
	says how often each cell moved, out of `count` frames. Gives the box as parts of the picture
	( left , top , width , height ) from 0 to 1, or None, and why there is none."""
	if len( pictures ) < 2:
		return None , "there are fewer than two slides"
	pictures = np.stack( pictures[ : MOST_PICTURES ] )
	_ , height , width = pictures.shape
	speaker = speaker_mask( moved , count , ( height , width ) )

	spread = pictures.max( axis=0 ).astype( np.int16 ) - pictures.min( axis=0 )
	content = ( spread > CHANGE ) & ~speaker
	if content.mean() < LEAST_CONTENT:
		return None , "the slides barely differ from each other"
	y0 , y1 = trimmed_extent( content.sum( axis=1 ) )
	x0 , x1 = trimmed_extent( content.sum( axis=0 ) )
	median = np.median( pictures , axis=0 ).astype( np.float32 )

	def grow( x0 , y0 , x1 , y1 ):
		y0 , y1 = snap( median , speaker , content , y0 , y1 , slice( x0 , x1 ) , height )
		x0 , x1 = snap( median.T , speaker.T , content.T , x0 , x1 , slice( y0 , y1 ) , width )
		return without_speaker( ( x0 , y0 , x1 , y1 ) , speaker , content )

	box , inside = grow( x0 , y0 , x1 , y1 )
	if not inside:
		# A speaker on the slide stops the box where it grows along it. Once it is cut away, the
		# sides that it stopped can grow on.
		box , inside = grow( *box )
	x0 , y0 , x1 , y1 = box
	area = ( x1 - x0 ) * ( y1 - y0 ) / ( width * height )
	if area < LEAST_AREA:
		return None , f"the slide area is too small, {area:.0%} of the picture"
	if area > MOST_AREA:
		return None , "the slides fill the picture"
	box = { "left": x0 / width , "top": y0 / height , "width": ( x1 - x0 ) / width , "height": ( y1 - y0 ) / height }
	return { name: round( float( part ) , 4 ) for name , part in box.items() } , "found"
