"""Tests of lambdas/find-slides, with a lecture of an hour whose slides are known."""

import importlib.machinery
import importlib.util
import json
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime , timezone
from pathlib import Path

import lambdas

try:
	import numpy as np
except ImportError:
	# The lambda's own python has it, and runs the tests of crop.py (see test_crop below).
	np = None

LAMBDA = "find-slides"


# Where the slides lie in the framed lecture, as parts of the frame: left , top , right , bottom.
# It is the same as in lecture.py, which cannot be imported without numpy.
FRAMED = ( 0.05 , 0.1 , 0.75 , 0.9 )

# How far each side of the box found may be from the true one, as a part of the picture.
TOLERANCE = 0.01


def lecture( *options ):
	"""Makes the video with the lambda's own packages, and gives it and when each slide came. The
	options are what lecture.py takes after the file."""
	with tempfile.TemporaryDirectory() as folder:
		path = Path( folder ) / "lecture.mp4"
		command = [ lambdas.program( LAMBDA )[ 0 ] , Path( __file__ ).parent / "lecture.py" , path , *map( str , options ) ]
		said = subprocess.run( command , capture_output=True , text=True , check=True ).stdout
		return path.read_bytes() , json.loads( said )


class Run:
	"""One run of the lambda, and everything it saved."""

	def __init__( self , contents , job=None , stop_after=None , runs=None , given=None , cancel=False ):
		self.notes , self.told , self.deleted , self.fields = [] , [] , [] , None
		self.stop_after , self.events = stop_after , []
		self.data = { "title": "A lecture" , "file": "video" } | ( { "runs": runs } if runs is not None else {} )
		answers = {
			"docs.get": lambda _: self.give( lambdas.doc( "v" , self.data ) ) ,
			"docs.set": self.set ,
			"docs.remove": self.remove ,
			"docs.batch": self.batch ,
			"files.list": lambda _: self.give( { "items": [ { "id": "video" } , { "id": "old" } ] } ) ,
			"files.delete": lambda given: self.give( self.deleted.append( given[ "file" ] ) ) ,
			"run.progress": lambda given: self.give( self.told.append( given ) ) ,
			"run.cancelled": lambda _: self.give( { "cancelled": cancel } ) ,
			"run.save": self.save ,
		}
		try:
			self.answer , _ = lambdas.call(
				LAMBDA , { "video": "v" } | ( given or {} ) , job=job or { "id": "j" , "try": 1 , "note": None } , time=600 ,
				answers=answers , files={ "video": contents } , written=( written := {} ) ,
			)
		except AssertionError:
			self.answer = None
		self.written = written

	def give( self , result ):
		return 200 , { "result": result or {} }

	def set( self , given ):
		self.events.append( ( "set" , list( given[ "fields" ] ) ) )
		if any( name.startswith( "/" ) for name in given[ "fields" ] ):
			# A beat of the run, which is written at a path.
			for path , value in given[ "fields" ].items():
				*names , last = path[ 1: ].split( "/" )
				where = self.data
				for name in names:
					where = where.setdefault( name , {} )
				where[ last ] = value
			return self.give( None )
		return self.give( setattr( self , "fields" , given[ "fields" ] ) )

	def remove( self , given ):
		for path in given[ "fields" ]:
			*names , last = path[ 1: ].split( "/" )
			where = self.data
			for name in names:
				where = where.get( name , {} )
			where.pop( last , None )
		self.events.append( ( "remove" , given[ "fields" ] ) )
		return self.give( None )

	def batch( self , given ):
		for change in given[ "changes" ]:
			{ "docs.set": self.set , "docs.remove": self.remove }[ change[ "verb" ] ]( change[ "input" ] )
		return self.give( { "results": [ {} for _ in given[ "changes" ] ] } )

	def save( self , given ):
		if self.stop_after is not None and len( self.notes ) >= self.stop_after:
			# As if the host was gone: the lambda ends with an error.
			return 500 , { "error": { "code": "host_failed" , "message": "It is gone." } }
		self.notes.append( given[ "note" ] )
		return self.give( None )


class FindSlides( unittest.TestCase ):
	@classmethod
	def setUpClass( cls ):
		cls.contents , cls.starts = lecture()

	def is_right( self , slides ):
		self.assertEqual( len( slides ) , len( self.starts ) )
		for slide , start in zip( slides , self.starts ):
			self.assertAlmostEqual( slide[ "at" ] , start , delta=1 )

	def test_every_slide_is_found_once( self ):
		run = Run( self.contents )
		self.assertEqual( run.answer , { "result": { "slides": 40 } } )
		self.is_right( run.fields[ "slides" ] )
		# The pictures of slides that got more later are gone.
		pictures = { name for name , ( about , _ ) in run.written.items() if "copy_of" not in about }
		self.assertEqual( set( run.deleted ) , { "old" } | pictures - { one[ "file" ] for one in run.fields[ "slides" ] } )
		self.assertGreater( len( run.deleted ) , 5 )
		for slide in run.fields[ "slides" ]:
			about , picture = run.written[ slide[ "file" ] ]
			self.assertEqual( ( about[ "doc" ] , about[ "type" ] ) , ( "v" , "image/jpeg" ) )
			self.assertTrue( picture.startswith( b"\xff\xd8" ) )
			copies = [ one for one , _ in run.written.values() if one.get( "copy_of" ) == slide[ "file" ] ]
			self.assertEqual( [ one[ "copy" ] for one in copies ] , [ "small" ] )
			self.assertEqual( ( slide[ "width" ] , slide[ "height" ] ) , ( 640 , 360 ) )
		done = [ one[ "done" ] for one in run.told ]
		self.assertEqual( done , sorted( done ) )
		self.assertLessEqual( done[ -1 ] , 1 )
		self.assertTrue( all( len( json.dumps( note ) ) < 60_000 for note in run.notes ) )
		# The slides fill the frame and the speaker is over the lower right corner. The box leaves
		# the speaker out by cutting off the strip on the right, which is what loses the least.
		box = run.fields[ "crop_suggested" ]
		self.assertEqual( ( box[ "left" ] , box[ "top" ] , box[ "height" ] ) , ( 0.0 , 0.0 , 1.0 ) )
		self.assertGreater( box[ "width" ] , 0.75 )
		self.assertLess( box[ "width" ] , 0.86 )

		# After a restart it goes on from its note, and finds the same.
		for number in ( 10 , 50 ):
			note = run.notes[ number ]
			with self.subTest( note=number ):
				again = Run( self.contents , { "id": "j" , "try": 2 , "note": note } )
				self.assertEqual( len( again.notes ) , len( run.notes ) - number - 1 )
				self.is_right( again.fields[ "slides" ] )
				# Each picture has a small copy.
				self.assertEqual( len( again.written ) , 2 * ( len( pictures ) - note[ "tried" ] ) )

	def test_the_box_is_the_same_after_a_restart( self ):
		# A restart in the looking, and one in the saving of the pictures.
		run = Run( self.contents )
		self.assertGreater( len( run.notes ) , 20 )
		for number in ( 2 , len( run.notes ) - 4 ):
			with self.subTest( note=number ):
				again = Run( self.contents , { "id": "j" , "try": 2 , "note": run.notes[ number ] } )
				self.assertEqual( again.fields[ "crop_suggested" ] , run.fields[ "crop_suggested" ] )

	def test_when_the_host_is_gone( self ):
		run = Run( self.contents , stop_after=5 )
		self.assertEqual( run.answer[ "error" ][ "code" ] , "host_failed" )
		self.assertIsNone( run.fields )

	def test_no_video( self ):
		for contents in ( b"" , b"Only a text." , self.contents[ :1000 ] ):
			with self.subTest( length=len( contents ) ):
				self.assertEqual( Run( contents ).answer[ "error" ][ "code" ] , "not_a_video" )


def stamp( seconds_ago=0 ):
	return datetime.fromtimestamp( time.time() - seconds_ago , timezone.utc ).strftime( "%Y-%m-%dT%H:%M:%SZ" )


def claim( run="r1" , seconds_ago=0 , text="loading" ):
	"""What a page writes into the doc when it takes the place of a search."""
	return { "id": run , "by": "Ada" , "at": stamp( seconds_ago ) , "beat": stamp( seconds_ago ) , "done": 0 , "text": text }


class Claimed( unittest.TestCase ):
	"""Only one search runs for a video, and the doc says which."""

	@classmethod
	def setUpClass( cls ):
		cls.contents , cls.starts = lecture( 120 , 4 , 360 )

	def test_a_run_that_has_the_place_gives_it_back_with_its_result( self ):
		run = Run( self.contents , runs={ "find": claim( text="waiting" ) } , given={ "run": "r1" } )
		self.assertEqual( run.answer , { "result": { "slides": len( run.fields[ "slides" ] ) } } )
		self.assertGreater( len( run.fields[ "slides" ] ) , 1 )
		self.assertEqual( [ one[ 0 ] for one in run.events[ -2: ] ] , [ "set" , "remove" ] )
		self.assertEqual( run.events[ -1 ] , ( "remove" , [ "/runs/find" ] ) )
		self.assertNotIn( "find" , run.data[ "runs" ] )

	def test_a_run_whose_place_is_somebody_elses_does_nothing( self ):
		for runs in ( { "find": claim( "other" ) } , {} , { "pdf": claim() } ):
			with self.subTest( runs=runs ):
				run = Run( self.contents , runs=runs , given={ "run": "r1" } )
				self.assertEqual( run.answer[ "error" ][ "code" ] , "not_claimed" )
				self.assertEqual( ( run.events , run.fields , run.written , run.deleted ) , ( [] , None , {} , [] ) )

	def test_a_run_without_a_place_stops_for_one_that_is_alive_and_goes_on_for_one_that_is_not( self ):
		run = Run( self.contents , runs={ "find": claim( "other" ) } )
		self.assertEqual( run.answer[ "error" ][ "code" ] , "running" )
		self.assertEqual( ( run.events , run.fields , run.written ) , ( [] , None , {} ) )
		# An export is another kind, and a run that has not written for a while is gone.
		for runs in ( { "pdf": claim( "other" ) } , { "find": claim( "other" , 151 ) } , None ):
			with self.subTest( runs=runs ):
				self.assertNotIn( "error" , Run( self.contents , runs=runs ).answer )

	def test_a_run_that_is_cancelled_gives_the_place_back_and_saves_nothing_else( self ):
		run = Run( self.contents , runs={ "find": claim() } , given={ "run": "r1" } , cancel=True )
		self.assertIsNone( run.fields )
		self.assertEqual( run.events[ -1 ] , ( "remove" , [ "/runs/find" ] ) )
		self.assertNotIn( "find" , run.data[ "runs" ] )

	def test_a_run_that_fails_gives_the_place_back( self ):
		run = Run( self.contents , runs={ "find": claim() } , given={ "run": "r1" } , stop_after=1 )
		self.assertEqual( run.answer[ "error" ][ "code" ] , "host_failed" )
		self.assertEqual( run.events[ -1 ] , ( "remove" , [ "/runs/find" ] ) )

	def test_a_bad_run_is_refused( self ):
		self.assertEqual( Run( self.contents , given={ "run": 5 } ).answer[ "error" ][ "code" ] , "bad_run" )


class Framed( unittest.TestCase ):
	"""A lecture whose slides lie in a rectangle on a backdrop, with the speaker beside them."""

	@classmethod
	def setUpClass( cls ):
		cls.contents , cls.starts = lecture( 600 , 12 , 360 , "framed" )
		cls.done = Run( cls.contents )

	def test_the_box_is_where_the_slides_are( self ):
		self.assertGreater( len( self.done.fields[ "slides" ] ) , 5 )
		box = self.done.fields[ "crop_suggested" ]
		self.assertEqual( set( box ) , { "left" , "top" , "width" , "height" } )
		found = ( box[ "left" ] , box[ "top" ] , box[ "left" ] + box[ "width" ] , box[ "top" ] + box[ "height" ] )
		for side , one , other in zip( ( "left" , "top" , "right" , "bottom" ) , found , FRAMED ):
			self.assertAlmostEqual( one , other , delta=TOLERANCE , msg=side )
		# Four places at most.
		self.assertTrue( all( round( part , 4 ) == part for part in box.values() ) )
		self.assertNotIn( "crop" , self.done.fields )

	def test_the_box_is_the_same_after_a_restart( self ):
		for number in ( 1 , len( self.done.notes ) - 3 ):
			with self.subTest( note=number ):
				again = Run( self.contents , { "id": "j" , "try": 2 , "note": self.done.notes[ number ] } )
				self.assertEqual( again.fields[ "crop_suggested" ] , self.done.fields[ "crop_suggested" ] )

	def test_the_note_is_small( self ):
		self.assertTrue( all( len( json.dumps( note ) ) < 60_000 for note in self.done.notes ) )


class Cuts( unittest.TestCase ):
	"""A lecture that goes back and forth between the slides and a camera."""

	def test_every_slide_is_found_and_the_camera_never( self ):
		contents , starts = lecture( 1200 , 20 , 360 , "cuts" )
		run = Run( contents )
		found = run.fields[ "slides" ]
		numbers = [ sum( start <= slide[ "taken" ] for start in starts ) - 1 for slide in found ]
		self.assertEqual( sorted( set( numbers ) ) , list( range( len( starts ) ) ) )
		# Only one that got more while the camera was on can be there twice.
		twice = [ number for number in set( numbers ) if numbers.count( number ) > 1 ]
		self.assertTrue( all( number % 3 == 1 for number in twice ) , twice )
		self.assertLessEqual( len( found ) , len( starts ) + 1 )
		ends = [ *starts[ 1: ] , 1200 ]
		for slide , number in zip( found , numbers ):
			part = ( slide[ "taken" ] - starts[ number ] ) / ( ends[ number ] - starts[ number ] )
			self.assertTrue( part < 0.35 or 0.55 < part < 0.8 , slide )
			if number not in twice:
				# One that fades in is there a second later.
				self.assertAlmostEqual( slide[ "at" ] , starts[ number ] , delta=1.5 )
		again = Run( contents , { "id": "j" , "try": 2 , "note": run.notes[ 5 ] } )
		self.assertEqual( [ one[ "at" ] for one in again.fields[ "slides" ] ] , [ one[ "at" ] for one in found ] )
		self.assertLess( max( len( json.dumps( note ) ) for note in run.notes ) , 30_000 )


class OneSlide( unittest.TestCase ):
	def test_there_is_no_box( self ):
		contents , _ = lecture( 60 , 1 , 360 , "framed" )
		run = Run( contents )
		self.assertEqual( run.answer , { "result": { "slides": 1 } } )
		self.assertIsNone( run.fields[ "crop_suggested" ] )
		self.assertEqual( len( run.fields[ "slides" ] ) , 1 )


class CropUnits( unittest.TestCase ):
	"""The tests of crop.py need numpy, so they run with the lambda's own python."""

	def test_crop( self ):
		command = [ lambdas.program( LAMBDA )[ 0 ] , __file__ , "units" ]
		done = subprocess.run( command , capture_output=True , text=True )
		self.assertEqual( done.returncode , 0 , done.stderr )


HIGH , WIDE = 360 , 640

# The slide on the backdrop, and the pane of the speaker beside it or over its lower right corner:
# left , top , right , bottom, in pixels.
SLIDE = ( 40 , 50 , 480 , 320 )
BESIDE = ( 500 , 150 , 620 , 300 )
OVER = ( 380 , 230 , 520 , 340 )

# The luma of the backdrop, of the paper, of the bar that is on every slide, and of what is written.
BACKDROP , PAPER , BAR , INK = 40 , 235 , 140 , 20


def picture( number , slide , bar=False ):
	"""Gives a gray picture with the slide on a backdrop. What is written moves with the number."""
	frame = np.full( ( HIGH , WIDE ) , BACKDROP , dtype=np.uint8 )
	left , top , right , bottom = slide
	frame[ top : bottom , left : right ] = PAPER
	if bar:
		frame[ top : top + 30 , left : right ] = BAR
	random = np.random.default_rng( number )
	for _ in range( 12 ):
		# Some words, always well inside the slide.
		x = int( random.integers( left + 30 , right - 110 ) )
		y = int( random.integers( top + 50 , bottom - 40 ) )
		frame[ y : y + 12 , x : x + int( random.integers( 40 , 80 ) ) ] = INK
	return frame


def with_speaker( frame , number , pane ):
	"""Puts a picture of somebody who moves in a pane."""
	left , top , right , bottom = pane
	noise = np.random.default_rng( 1000 + number ).integers( 0 , 255 , ( ( bottom - top ) // 10 , ( right - left ) // 10 ) , dtype=np.uint8 )
	frame[ top : bottom , left : right ] = np.kron( noise , np.ones( ( 10 , 10 ) , dtype=np.uint8 ) )
	return frame


def moves( pane , rows=36 , columns=64 , count=100 ):
	"""Gives the map of a video in which the pane moves all the time."""
	moved = np.zeros( ( rows , columns ) , dtype=np.int64 )
	if pane:
		left , top , right , bottom = pane
		moved[ top * rows // HIGH : bottom * rows // HIGH + 1 , left * columns // WIDE : right * columns // WIDE + 1 ] = count
	return moved , count


@unittest.skipIf( np is None , "needs numpy" )
class CropTests( unittest.TestCase ):
	"""The method of the app VideoToSlides, with small made-up pictures."""

	@classmethod
	def setUpClass( cls ):
		sys.path.insert( 0 , str( lambdas.LAMBDAS / LAMBDA ) )
		import crop
		cls.crop = crop

	def find( self , pictures , pane ):
		return self.crop.find( pictures , *moves( pane ) )

	def box_of( self , found ):
		box , why = found
		self.assertIsNotNone( box , why )
		return ( box[ "left" ] * WIDE , box[ "top" ] * HIGH , ( box[ "left" ] + box[ "width" ] ) * WIDE , ( box[ "top" ] + box[ "height" ] ) * HIGH )

	def assert_near( self , found , true , delta=6 ):
		for one , other in zip( found , true ):
			self.assertAlmostEqual( one , other , delta=delta , msg=f"{found} against {true}" )

	def test_speaker_beside_the_slide( self ):
		pictures = [ with_speaker( picture( n , SLIDE ) , n , BESIDE ) for n in range( 6 ) ]
		self.assert_near( self.box_of( self.find( pictures , BESIDE ) ) , SLIDE )

	def test_without_a_speaker( self ):
		pictures = [ picture( n , SLIDE ) for n in range( 6 ) ]
		self.assert_near( self.box_of( self.find( pictures , None ) ) , SLIDE )

	def test_speaker_on_the_slide_is_cut_away( self ):
		pictures = [ with_speaker( picture( n , SLIDE ) , n , OVER ) for n in range( 6 ) ]
		x0 , y0 , x1 , y1 = self.box_of( self.find( pictures , OVER ) )
		self.assertTrue( x1 <= OVER[ 0 ] or y1 <= OVER[ 1 ] , ( x0 , y0 , x1 , y1 ) )
		# The rest of the slide is kept.
		self.assert_near( ( x0 , y0 ) , SLIDE[ :2 ] )

	def test_a_bar_on_every_slide_is_kept( self ):
		pictures = [ with_speaker( picture( n , SLIDE , bar=True ) , n , BESIDE ) for n in range( 6 ) ]
		self.assert_near( self.box_of( self.find( pictures , BESIDE ) ) , SLIDE )

	def test_slides_that_fill_the_frame_have_no_box( self ):
		box , why = self.find( [ picture( n , ( 0 , 0 , WIDE , HIGH ) ) for n in range( 6 ) ] , None )
		self.assertIsNone( box )
		self.assertIn( "fill" , why )

	def test_one_picture_is_not_enough( self ):
		self.assertIsNone( self.find( [ picture( 0 , SLIDE ) ] , None )[ 0 ] )
		self.assertIsNone( self.find( [] , None )[ 0 ] )

	def test_slides_that_do_not_differ_have_no_box( self ):
		box , why = self.find( [ picture( 0 , SLIDE ) ] * 6 , None )
		self.assertIsNone( box )
		self.assertIn( "differ" , why )

	def test_a_small_slide_has_no_box( self ):
		box , why = self.find( [ picture( n , ( 100 , 100 , 300 , 200 ) ) for n in range( 6 ) ] , None )
		self.assertIsNone( box )
		self.assertIn( "small" , why )

	def test_the_box_is_in_parts_of_the_picture( self ):
		box , _ = self.find( [ picture( n , SLIDE ) for n in range( 6 ) ] , None )
		self.assertEqual( list( box ) , [ "left" , "top" , "width" , "height" ] )
		self.assertTrue( all( 0 <= part <= 1 and round( part , 4 ) == part for part in box.values() ) )

	def test_at_most_sixty_pictures_are_used( self ):
		pictures = [ picture( n , SLIDE ) for n in range( 70 ) ]
		self.assertIsNotNone( self.find( pictures , None )[ 0 ] )

	def test_the_speaker_is_where_it_moves_often( self ):
		moved = np.zeros( ( 36 , 64 ) , dtype=np.int64 )
		# Two parts, and one that touches in a corner is one with the first.
		moved[ 2 : 4 , 3 : 6 ] = 100
		moved[ 4 , 6 ] = 100
		moved[ 20 , 40 ] = 100
		# Not often enough.
		moved[ 30 , 10 ] = 14
		self.assertEqual( sorted( self.crop.moving_boxes( moved , 100 ) ) , [ ( 2 , 4 , 3 , 6 ) , ( 20 , 20 , 40 , 40 ) ] )
		self.assertEqual( self.crop.moving_boxes( moved , 0 ) , [] )
		mask = self.crop.speaker_mask( moved , 100 , ( HIGH , WIDE ) )
		self.assertTrue( mask[ 20 * 10 + 5 , 40 * 10 + 5 ] )
		self.assertFalse( mask[ 30 * 10 + 5 , 10 * 10 + 5 ] )
		self.assertFalse( self.crop.speaker_mask( moved , 0 , ( HIGH , WIDE ) ).any() )

	def test_a_lone_cursor_is_left_out_of_the_extent( self ):
		mass = np.zeros( 1000 )
		mass[ 300 : 600 ] = 10
		mass[ 900 ] = 1
		self.assertEqual( self.crop.trimmed_extent( mass ) , ( 300 , 600 ) )
		# Mass that touches the middle is kept whole.
		mass[ 295 : 300 ] = 1
		self.assertEqual( self.crop.trimmed_extent( mass ) , ( 295 , 600 ) )


@unittest.skipIf( np is None , "needs numpy" )
class FindingTests( unittest.TestCase ):
	"""What main does around crop.py."""

	def test_a_video_that_cannot_be_read_leaves_no_box( self ):
		sys.path.insert( 0 , str( lambdas.LAMBDAS / LAMBDA ) )
		import video
		self.assertIsNone( video.picture( "/nowhere/video.mp4" , 1.0 , 640 , 360 ) )
		loader = importlib.machinery.SourceFileLoader( "find_main" , str( lambdas.LAMBDAS / LAMBDA / "main" ) )
		module = importlib.util.module_from_spec( importlib.util.spec_from_loader( "find_main" , loader ) )
		loader.exec_module( module )

		class Told:
			found = [ { "taken": at , "width": 1920 , "height": 1080 } for at in ( 5.0 , 50.0 , 90.0 ) ]
			fine = np.zeros( ( 36 , 64 ) , dtype=np.int64 )
			count = 10

		self.assertIsNone( module.suggest( Told , "/nowhere/video.mp4" ) )
		Told.found = Told.found[ :1 ]
		self.assertIsNone( module.suggest( Told , "/nowhere/video.mp4" ) )


if __name__ == "__main__":
	if sys.argv[ 1: ] == [ "units" ]:
		sys.argv.pop()
		sys.exit( not unittest.main( argv=[ sys.argv[ 0 ] , "CropTests" , "FindingTests" ] , exit=False ).result.wasSuccessful() )
	sys.exit( not unittest.main( exit=False ).result.wasSuccessful() )
