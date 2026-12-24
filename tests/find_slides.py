"""Tests of lambdas/find-slides, with a lecture of an hour whose slides are known."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import lambdas

LAMBDA = "find-slides"


def lecture():
	"""Makes the video with the lambda's own packages, and gives it and when each slide came."""
	with tempfile.TemporaryDirectory() as folder:
		path = Path( folder ) / "lecture.mp4"
		command = [ lambdas.program( LAMBDA )[ 0 ] , Path( __file__ ).parent / "lecture.py" , path ]
		said = subprocess.run( command , capture_output=True , text=True , check=True ).stdout
		return path.read_bytes() , json.loads( said )


class Run:
	"""One run of the lambda, and everything it saved."""

	def __init__( self , contents , job=None , stop_after=None ):
		self.notes , self.told , self.deleted , self.fields = [] , [] , [] , None
		self.stop_after = stop_after
		answers = {
			"docs.get": lambda _: self.give( lambdas.doc( "v" , { "title": "A lecture" , "file": "video" } ) ) ,
			"docs.set": lambda given: self.give( setattr( self , "fields" , given[ "fields" ] ) ) ,
			"files.list": lambda _: self.give( { "items": [ { "id": "video" } , { "id": "old" } ] } ) ,
			"files.delete": lambda given: self.give( self.deleted.append( given[ "file" ] ) ) ,
			"run.progress": lambda given: self.give( self.told.append( given ) ) ,
			"run.cancelled": lambda _: self.give( { "cancelled": False } ) ,
			"run.save": self.save ,
		}
		try:
			self.answer , _ = lambdas.call(
				LAMBDA , { "video": "v" } , job=job or { "id": "j" , "try": 1 , "note": None } , time=600 ,
				answers=answers , files={ "video": contents } , written=( written := {} ) ,
			)
		except AssertionError:
			self.answer = None
		self.written = written

	def give( self , result ):
		return 200 , { "result": result or {} }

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

		# After a restart it goes on from its note, and finds the same.
		for number in ( 10 , 50 ):
			note = run.notes[ number ]
			with self.subTest( note=number ):
				again = Run( self.contents , { "id": "j" , "try": 2 , "note": note } )
				self.assertEqual( len( again.notes ) , len( run.notes ) - number - 1 )
				self.is_right( again.fields[ "slides" ] )
				# Each picture has a small copy.
				self.assertEqual( len( again.written ) , 2 * ( len( pictures ) - note[ "tried" ] ) )

	def test_when_the_host_is_gone( self ):
		run = Run( self.contents , stop_after=5 )
		self.assertEqual( run.answer[ "error" ][ "code" ] , "host_failed" )
		self.assertIsNone( run.fields )

	def test_no_video( self ):
		for contents in ( b"" , b"Only a text." , self.contents[ :1000 ] ):
			with self.subTest( length=len( contents ) ):
				self.assertEqual( Run( contents ).answer[ "error" ][ "code" ] , "not_a_video" )


if __name__ == "__main__":
	sys.exit( not unittest.main( exit=False ).result.wasSuccessful() )
