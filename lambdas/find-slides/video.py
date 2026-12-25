"""Everything that runs ffmpeg."""

import json
import subprocess

import numpy as np

# How many frames of a second are compared, and their size.
RATE = 6
WIDTH , HEIGHT = 160 , 90

# How wide the small copy of a picture is.
COPY = 512

# The size at which two slides are compared.
SMALL = 128

QUIET = [ "-nostdin" , "-v" , "error" ]


class NotAVideo( Exception ):
	"""ffmpeg cannot read it."""


def length_of( path ):
	"""Gives how long a video is, in seconds."""
	command = [ "ffprobe" , "-v" , "error" , "-select_streams" , "v:0" , "-of" , "json" ]
	command += [ "-show_entries" , "stream=width:format=duration" , path ]
	done = subprocess.run( command , stdin=subprocess.DEVNULL , capture_output=True )
	try:
		about = json.loads( done.stdout )
		length = float( about[ "format" ][ "duration" ] )
	except ( ValueError , KeyError ):
		raise NotAVideo from None
	# A picture and a sound with a cover have a stream that looks like a video.
	if done.returncode != 0 or not about.get( "streams" ) or length < 0.5:
		raise NotAVideo
	return length


def frames( path , start , length ):
	"""Gives the small gray frames of a part of the video, one after the other."""
	scale = f"scale={WIDTH}:{HEIGHT}:flags=area:out_range=full"
	command = [ "ffmpeg" , *QUIET , "-ss" , f"{start:.3f}" , "-i" , path , "-t" , f"{length:.3f}" ]
	command += [ "-an" , "-sn" , "-dn" , "-threads" , "1" , "-vf" , f"fps={RATE},{scale},format=gray" ]
	command += [ "-f" , "rawvideo" , "-" ]
	size = WIDTH * HEIGHT
	with subprocess.Popen( command , stdin=subprocess.DEVNULL , stdout=subprocess.PIPE ) as process:
		while len( raw := process.stdout.read( size ) ) == size:
			yield np.frombuffer( raw , dtype=np.uint8 ).reshape( HEIGHT , WIDTH ).astype( np.int16 )


def picture( path , at , width , height ):
	"""Gives the gray picture at one moment, of this size, or None if there is none then."""
	scale = f"scale={width}:{height}:flags=area:out_range=full"
	command = [ "ffmpeg" , *QUIET , "-ss" , f"{at:.3f}" , "-i" , path , "-frames:v" , "1" , "-threads" , "1" ]
	command += [ "-an" , "-sn" , "-dn" , "-vf" , f"{scale},format=gray" , "-f" , "rawvideo" , "-" ]
	raw = subprocess.run( command , stdin=subprocess.DEVNULL , capture_output=True ).stdout
	if len( raw ) != width * height:
		return None
	return np.frombuffer( raw , dtype=np.uint8 ).reshape( height , width )


def grab( path , at , picture ):
	"""Writes the picture at one moment as a JPEG, and a small copy beside it. Gives its size and a
	tiny gray one to compare, or None if there is no picture then."""
	command = [ "ffmpeg" , "-y" , *QUIET , "-ss" , f"{at:.3f}" , "-i" , path , "-frames:v" , "1" , "-threads" , "1" ]
	command += [ "-pix_fmt" , "yuvj420p" , "-q:v" , "2" , picture ]
	done = subprocess.run( command , stdin=subprocess.DEVNULL )
	if done.returncode != 0:
		return None
	command = [ "ffprobe" , "-v" , "error" , "-of" , "csv=p=0" , "-show_entries" , "stream=width,height" , picture ]
	size = subprocess.run( command , stdin=subprocess.DEVNULL , capture_output=True , text=True ).stdout
	command = [ "ffmpeg" , *QUIET , "-i" , picture , "-vf" , f"scale={SMALL}:{SMALL}:flags=area,format=gray" ]
	raw = subprocess.run( [ *command , "-f" , "rawvideo" , "-" ] , stdin=subprocess.DEVNULL , capture_output=True ).stdout
	if len( raw ) != SMALL * SMALL:
		return None
	command = [ "ffmpeg" , "-y" , *QUIET , "-i" , picture , "-vf" , f"scale='min({COPY},iw)':-2:flags=area" ]
	subprocess.run( [ *command , "-q:v" , "4" , f"{picture}.small.jpg" ] , stdin=subprocess.DEVNULL , check=True )
	width , height = ( int( one ) for one in size.strip().split( "," )[ :2 ] )
	return ( width , height ) , np.frombuffer( raw , dtype=np.uint8 ).reshape( SMALL , SMALL ).astype( np.float32 )
