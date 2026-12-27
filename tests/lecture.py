"""Makes the video of a lecture whose slides are known: some fade in, on some the points come one
by one, with a diagram in between, and the speaker moves in a corner all the time.

  python3 tests/lecture.py <file> [seconds] [slides] [height] [layout]

The layout is `corner` for slides that fill the frame, with the speaker over their lower right
corner, as it is without one. In `framed` the slides lie in a rectangle on a backdrop, with the
speaker in a pane beside them. In `cuts` the video goes to a camera and back while each slide is
shown, and the speaker is only there."""

import json
import subprocess
import sys

import numpy as np

RATE = 10
FADE = 1.0

# Where the slides lie in a framed lecture, as parts of the frame: left , top , right , bottom.
FRAMED = ( 0.05 , 0.1 , 0.75 , 0.9 )

# The pane of the speaker and the logo in a framed lecture, in pixels of a frame 640 wide and 360
# high: left , top , right , bottom. The logo is the same in every picture.
PANE = ( 490 , 160 , 600 , 240 )
LOGO = ( 500 , 20 , 620 , 50 )

# The luma of the backdrop and of the logo.
BACKDROP , LOGO_LUMA = 40 , 110


def texts( random , shape , top , lines , scale ):
	"""Gives where the ink of some lines is, line by line. What is written looks like words."""
	height , width = shape
	for number in range( lines ):
		line = np.zeros( shape , dtype=bool )
		size = 12 * scale
		y = top + number * 2 * size
		letters = random.random( ( 6 , int( random.integers( 50 , 90 ) ) ) ) < 0.4
		letters[ : , random.random( letters.shape[ 1 ] ) < 0.2 ] = False
		ink = np.kron( letters , np.ones( ( 2 * scale , 5 * scale ) , dtype=bool ) )[ : , : width - 120 * scale ]
		line[ y : y + ink.shape[ 0 ] , 40 * scale : 40 * scale + ink.shape[ 1 ] ] = ink[ : height - y ]
		yield line


def make( path , length=3600 , count=40 , height=360 , layout="corner" ):
	"""Writes the video, and gives when each slide came."""
	random = np.random.default_rng( 7 )
	scale , width = height // 360 , height * 16 // 9
	shape = frame = ( height , width )
	if layout == "framed":
		left , top , right , bottom = ( round( part * size ) for part , size in zip( FRAMED , ( width , height ) * 2 ) )
		shape = ( bottom - top , right - left )
		backdrop = np.full( frame , BACKDROP , dtype=np.uint8 )
		x0 , y0 , x1 , y1 = ( one * scale for one in LOGO )
		backdrop[ y0 : y1 , x0 : x1 ] = LOGO_LUMA
	# No two slides are as long, and none is short.
	parts = random.uniform( 0.6 , 1.4 , count )
	starts = np.round( np.concatenate( [ [ 0 ] , np.cumsum( parts )[ :-1 ] / parts.sum() * length ] ) , 1 )
	ends = [ *starts[ 1: ] , length ]
	command = [ "ffmpeg" , "-y" , "-nostdin" , "-v" , "error" , "-f" , "rawvideo" , "-pix_fmt" , "gray" ]
	command += [ "-s" , f"{width}x{height}" , "-r" , str( RATE ) , "-i" , "/dev/stdin" , "-c:v" , "libx264" ]
	command += [ "-preset" , "ultrafast" , "-crf" , "28" , "-pix_fmt" , "yuv420p" , "-g" , "100" , path ]
	with subprocess.Popen( command , stdin=subprocess.PIPE ) as process:
		before = np.zeros( shape , dtype=np.uint8 )
		for number , ( start , end ) in enumerate( zip( starts , ends ) ):
			paper = int( random.integers( 200 , 250 ) )
			slide = np.full( shape , paper , dtype=np.uint8 )
			slide[ : 40 * scale ] = int( random.integers( 20 , 120 ) )
			# A picture beside the text, which is somewhere else on each slide.
			x , y = int( random.integers( 40 , 380 ) ) * scale , int( random.integers( 60 , 180 ) ) * scale
			slide[ y : y + 90 * scale , x : x + 160 * scale ] = int( random.integers( 60 , 180 ) )
			lines = list( texts( random , shape , 60 * scale , 7 , scale ) )
			for line in lines:
				# Text goes around a picture.
				line[ y - 8 * scale : y + 98 * scale , x - 8 * scale : x + 168 * scale ] = False
			comes_in_points , fades = number % 3 == 1 , number % 4 == 2
			frames = round( ( end - start ) * RATE )
			for frame in range( frames ):
				if comes_in_points and lines and frame == round( frames * ( 8 - len( lines ) ) / 10 ) or not comes_in_points and frame == 0:
					for line in lines[ :1 ] if comes_in_points else lines:
						slide[ line ] = 30
					lines = lines[ 1: ] if comes_in_points else []
					if comes_in_points and len( lines ) == 3:
						slide[ 276 * scale : 340 * scale , 40 * scale : 460 * scale ] = 90
				picture = slide.copy()
				if fades and number and frame < FADE * RATE:
					part = ( frame + 1 ) / ( FADE * RATE )
					picture = ( before * ( 1 - part ) + slide * part ).astype( np.uint8 )
				if layout == "cuts":
					# To the camera and back to the same slide, and to the camera before the next one.
					part = frame / frames
					if 0.35 <= part < 0.55 or part >= 0.8:
						picture = camera( random , shape )
				elif layout == "framed":
					picture , inner = backdrop.copy() , picture
					picture[ top : bottom , left : right ] = inner
					x0 , y0 , x1 , y1 = ( one * scale for one in PANE )
					speaker( picture[ y0 : y1 , x0 : x1 ] , start + frame / RATE , scale )
				else:
					speaker( picture , start + frame / RATE , scale )
				process.stdin.write( picture.tobytes() )
			before = slide
	if process.returncode != 0:
		raise SystemExit( "ffmpeg could not write the video" )
	return [ float( start ) for start in starts ]


def camera( random , shape ):
	"""Gives a picture of a dark room with somebody in it who is somewhere else each time."""
	height , width = shape
	picture = np.full( shape , 50 , dtype=np.uint8 )
	x = int( random.integers( width // 4 , width // 2 ) )
	picture[ height // 4 : , x : x + width // 4 ] = 150
	return picture


def speaker( picture , at , scale ):
	"""Draws somebody who moves, in the lower right corner."""
	height , width = picture.shape
	tall , wide = 80 * scale , 110 * scale
	corner = picture[ height - tall : , width - wide : ]
	corner[ : ] = 90
	x = int( wide / 2 + 20 * scale * np.sin( at * 2 ) + 8 * scale * np.sin( at * 5.3 ) )
	y = int( 14 * scale + 4 * scale * np.sin( at * 3.1 ) )
	corner[ y : , x - 16 * scale : x + 16 * scale ] = 170
	corner[ y : y + 22 * scale , x - 9 * scale : x + 9 * scale ] = 215


if __name__ == "__main__":
	print( json.dumps( make( sys.argv[ 1 ] , *( int( one ) for one in sys.argv[ 2:5 ] ) , *sys.argv[ 5: ] ) ) )
