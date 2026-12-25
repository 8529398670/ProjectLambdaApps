"""Finds the moments at which a new slide is on the screen, and when to take its picture. The
numbers come from real lectures with the speaker in a corner."""

from bisect import bisect_left , bisect_right
from collections import deque

import numpy as np

import crop
import video

# How much two frames in a row differ if the slide changed: the mean over all pixels, of 255.
CHANGE = 3.0

# A slide that fades in changes little from frame to frame, so each frame is also compared with
# the one this many seconds before. A speaker who moves changes few cells, and a new slide many.
FADE = 2.0
FADE_CELL = 10
FADE_CELL_CHANGE = 8
FADE_CELLS = 0.12

# Changes closer to one another are one change, in seconds.
GAP = 0.5
SETTLED = 3.0

# A picture is taken this long before the next change, when all points of the slide are there, but
# at least so long after the slide came.
BEFORE_NEXT = 1.0
AFTER_CHANGE = 0.5

# A camera changes all the time. This many changes within the window are no slides, if that goes
# on for a while. When it ends in a picture that stays, that one is a slide.
CAMERA_WINDOW = 20.0
CAMERA_CHANGES = 4
CAMERA_PAUSE = 40.0
CAMERA_LENGTH = 8.0
CAMERA_LEAST = 5
STAYS = 10.0

# Two slides are the same if fewer of these cells differ by more than this.
CELLS = 16
CELL_CHANGE = 18
CELLS_CHANGED = 0.005

# What differs this much from most of its cell is written or drawn there. It is gone where at least
# half of that difference is, and one cell in which this part is gone makes another slide. A lost slide
# is worse than one that is there twice.
INK = 12
INK_LEAST = 3
INK_GONE = 0.2

# A cell in which something moves in so many of the frames shows a speaker, and says nothing about
# the slide.
MOVES = 6
MOVES_OFTEN = 0.15


def cells( frame , size ):
	"""Gives the mean of each square of this many pixels."""
	rows , columns = frame.shape[ 0 ] // size , frame.shape[ 1 ] // size
	return frame[ : rows * size , : columns * size ].reshape( rows , size , columns , size ).mean( axis=( 1 , 3 ) )


def busiest( moved , across=CELLS , down=CELLS ):
	"""Gives the pixel of each cell that moved most often, in this many cells across and down."""
	rows = np.arange( video.HEIGHT ) * down // video.HEIGHT
	columns = np.arange( video.WIDTH ) * across // video.WIDTH
	most = np.zeros( ( down , across ) , dtype=np.int64 )
	np.maximum.at( most , ( rows[ : , None ] , columns[ None , : ] ) , moved )
	return most


def changes_in( path , start , end ):
	"""Looks through a part of a video. Gives the moments of all changes in it, how often
	something moved in each cell, the same in the finer cells for the crop, and how many frames
	there were. It begins a little earlier, so that it does not matter where a part begins."""
	first = max( 0.0 , start - 2 * FADE )
	past = deque( maxlen=round( FADE * video.RATE ) )
	changes , moved , count = [] , np.zeros( ( video.HEIGHT , video.WIDTH ) , dtype=np.int64 ) , 0
	last = float( "-inf" )
	for number , frame in enumerate( video.frames( path , first , end - first ) ):
		at = first + number / video.RATE
		if past:
			difference = np.abs( frame - past[ -1 ] )
			is_change = difference.mean() >= CHANGE
			if not is_change and len( past ) == past.maxlen and at - last >= FADE:
				fade = np.abs( frame - past[ 0 ] )
				is_change = fade.mean() >= CHANGE and ( cells( fade , FADE_CELL ) > FADE_CELL_CHANGE ).mean() >= FADE_CELLS
			if is_change:
				last = at
			if at >= start:
				count += 1
				moved += difference > MOVES
				if is_change:
					changes.append( round( at , 2 ) )
		past.append( frame )
	return changes , busiest( moved ) , busiest( moved , crop.COLUMNS , crop.ROWS ) , count


def without_close( changes ):
	kept = []
	for at in changes:
		if not kept or at - kept[ -1 ] >= GAP:
			kept.append( at )
	return kept


def camera_times( changes ):
	"""Gives the first and the last change of each time in which a camera was on the screen, and
	whether a slide came after it."""
	def is_busy( at ):
		return bisect_right( changes , at + CAMERA_WINDOW / 2 ) - bisect_left( changes , at - CAMERA_WINDOW / 2 ) >= CAMERA_CHANGES

	runs = []
	for place , at in enumerate( changes ):
		if not is_busy( at ):
			continue
		if runs and ( place == runs[ -1 ][ 1 ] + 1 or at - changes[ runs[ -1 ][ 1 ] ] <= CAMERA_PAUSE ):
			runs[ -1 ][ 1 ] = place
		else:
			runs.append( [ place , place ] )
	times = []
	for first , last in runs:
		if changes[ last ] - changes[ first ] < CAMERA_LENGTH or last - first + 1 < CAMERA_LEAST:
			continue
		following = changes[ last + 1 ] if last + 1 < len( changes ) else float( "inf" )
		times.append( ( changes[ first ] , changes[ last ] , following - changes[ last ] >= STAYS ) )
	return times


def plan( changes , length ):
	"""Gives when each slide came, and when to take its picture."""
	changes = without_close( changes )
	cameras = camera_times( changes )

	def is_slide( at ):
		return all( at < first or at > last or ( stays and at == last ) for first , last , stays in cameras )

	starts = [ at for at in changes if is_slide( at ) ]
	# What is there from the beginning came with no change.
	if not changes or ( changes[ 0 ] >= SETTLED and starts[ :1 ] == changes[ :1 ] ):
		starts.insert( 0 , 0.0 )
	# A slide that comes in steps began with the first, and is there with the last.
	settled = []
	for at in starts:
		if settled and at - settled[ -1 ][ 1 ] < SETTLED:
			settled[ -1 ][ 1 ] = at
		else:
			settled.append( [ at , at ] )

	planned = []
	for first , start in settled:
		place = bisect_right( changes , start )
		end = changes[ place ] if place < len( changes ) else length
		at = end - BEFORE_NEXT
		if at < start + AFTER_CHANGE:
			at = ( start + end ) / 2
		planned.append( ( first , round( max( 0.0 , min( at , length - 0.2 ) ) , 2 ) ) )
	return planned


def adds_to( one , other , moved , count ):
	"""Says whether the second picture has everything that is on the first, and more, as when the
	points of a slide come one by one. Each cell counts alone, so that another title is enough to
	be another slide."""
	size = video.SMALL // CELLS
	still = np.kron( moved <= MOVES_OFTEN * count , np.ones( ( size , size ) , dtype=bool ) )
	squares = one.reshape( CELLS , size , CELLS , size )
	paper = np.median( squares , axis=( 1 , 3 ) , keepdims=True )
	before , after = ( np.abs( picture.reshape( squares.shape ) - paper ).reshape( one.shape ) for picture in ( one , other ) )
	ink = ( before > INK ) & still
	gone = ink & ( after < before / 2 )
	inks , gones = ( cells( part.astype( np.float32 ) , size ) * size * size for part in ( ink , gone ) )
	return not ( ( inks >= INK_LEAST ) & ( gones > INK_GONE * inks ) ).any()


def is_same( one , other , moved , count ):
	"""Says whether two small gray pictures show the same slide."""
	still = moved <= MOVES_OFTEN * count
	size = video.SMALL // CELLS
	differs = np.abs( cells( one , size ) - cells( other , size ) ) > CELL_CHANGE
	return ( differs & still ).sum() < CELLS_CHANGED * max( 1 , still.sum() )
