"""Tests of the lambdas that bring a video from a link and send slides out: fetch-video, from-link,
to-google and publish-slides. Nothing here leaves this computer."""

import base64
import importlib.machinery
import importlib.util

import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from http.server import BaseHTTPRequestHandler , ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import lambdas

RUN = "a-run"
DOC = "a-video"


def ok( result=None ):
	return 200 , { "result": result }


def refuse( status , code ):
	return status , { "error": { "code": code , "message": "It did not work." } }


class Served:
	"""A small web server with some answers by their path: a status, headers and a body. What was sent
	to it is in `got`."""

	def __init__( self , answers ):
		got = self.got = []

		class Handler( BaseHTTPRequestHandler ):
			def give( self , with_body=True ):
				body = self.rfile.read( int( self.headers[ "Content-Length" ] or 0 ) )
				got.append( ( self.command , self.path , dict( self.headers ) , body ) )
				status , headers , contents = answers.get( self.path.split( "?" )[ 0 ] , ( 404 , {} , b"nothing" ) )
				self.send_response( status )
				for name , value in ( { "Content-Length": str( len( contents ) ) } | headers ).items():
					self.send_header( name , value )
				self.end_headers()
				if with_body:
					self.wfile.write( contents )

			do_GET = do_POST = do_PUT = give

			def do_HEAD( self ):
				self.give( False )

			def log_message( self , *_ ):
				pass

		self.server = ThreadingHTTPServer( ( "127.0.0.1" , 0 ) , Handler )
		self.address = f"http://127.0.0.1:{self.server.server_port}"
		Thread( target=self.server.serve_forever , args=( 0.01 , ) , daemon=True ).start()

	def __enter__( self ):
		return self

	def __exit__( self , *_ ):
		self.server.shutdown()
		self.server.server_close()


def verbs( requests , *wanted ):
	return [ one for one in requests if one[ "verb" ] in wanted ]


@unittest.skipUnless( shutil.which( "ffmpeg" ) , "ffmpeg is not here" )
class Fetching( unittest.TestCase ):
	@classmethod
	def setUpClass( cls ):
		with tempfile.TemporaryDirectory() as folder:
			path = Path( folder ) / "video.mp4"
			command = [ "ffmpeg" , "-v" , "error" , "-f" , "lavfi" , "-i" , "testsrc=size=320x180:rate=10:duration=3" , "-movflags" , "+faststart" , path ]
			subprocess.run( command , check=True )
			cls.video = path.read_bytes()

	def fetch( self , answers , path ):
		written = {}
		with Served( answers ) as web:
			answer , requests = lambdas.call( "fetch-video" , { "address": f"{web.address}{path}" } , written=written , answers={ "run.progress": lambda _: ok() } , time=120 )
		return answer , written , requests

	def test_a_link_to_a_file( self ):
		answer , written , _ = self.fetch( { "/A lecture.mp4".replace( " " , "%20" ): ( 200 , { "Content-Type": "video/mp4" } , self.video ) } , "/A%20lecture.mp4" )
		[ ( name , ( about , contents ) ) ] = written.items()
		self.assertEqual( answer[ "result" ][ "file" ] , name )
		self.assertEqual( answer[ "result" ][ "title" ] , "A lecture" )
		self.assertEqual( about , { "name": "A lecture.mp4" , "type": "video/mp4" } )
		self.assertEqual( contents , self.video )

	def test_a_page_that_shows_a_video( self ):
		page = b'<!doctype html><title>Week 3</title><video controls src="/files/week3.mp4"></video>'
		answers = { "/week3": ( 200 , { "Content-Type": "text/html" } , page ) , "/files/week3.mp4": ( 200 , { "Content-Type": "video/mp4" } , self.video ) }
		answer , written , _ = self.fetch( answers , "/week3" )
		self.assertIn( "Week 3" , answer[ "result" ][ "title" ] )
		self.assertEqual( [ contents for _ , contents in written.values() ] , [ self.video ] )

	def test_a_video_that_ends_in_the_middle( self ):
		half = self.video[ : len( self.video ) // 2 ]
		answers = { "/half.mp4": ( 200 , { "Content-Type": "video/mp4" , "Content-Length": str( len( self.video ) ) } , half ) }
		answer , written , _ = self.fetch( answers , "/half.mp4" )
		self.assertEqual( answer[ "error" ][ "code" ] , "not_reached" , answer )
		self.assertEqual( written , {} )

	def test_what_is_no_video( self ):
		page = ( 200 , { "Content-Type": "text/html" } , b"<!doctype html><title>News</title><p>Nothing to see." )
		answer , written , _ = self.fetch( { "/news": page } , "/news" )
		self.assertEqual( answer[ "error" ][ "code" ] , "no_video" , answer )
		answer , written , _ = self.fetch( {} , "/gone" )
		self.assertIn( answer[ "error" ][ "code" ] , ( "not_reached" , "no_video" ) )
		self.assertEqual( written , {} )

	def test_what_is_no_address( self ):
		for address in ( "file:///etc/passwd" , "ftp://example.org/a.mp4" , "https://me:secret@example.org/a.mp4" , "https://" , " " ):
			answer , requests = lambdas.call( "fetch-video" , { "address": address } , time=60 )
			self.assertEqual( answer[ "error" ][ "code" ] , "bad_address" , address )
			self.assertEqual( requests , [] )

	def test_the_health_check( self ):
		self.assertEqual( lambdas.call( "fetch-video" , {} , time=60 )[ 0 ] , { "result": {} } )


class FromLink( unittest.TestCase ):
	def run_it( self , data=None , given=None , failing=None ):
		"""Runs the lambda on a doc that changes with it. `failing` is the lambda that ends badly."""
		data = { "title": "" , "link": "example.org/a" , "runs": { "find": { "id": RUN } } } | ( data or {} )

		def set_fields( sent ):
			for path , value in sent[ "fields" ].items():
				if path.startswith( "/runs/find/" ):
					data[ "runs" ][ "find" ][ path.rsplit( "/" , 1 )[ 1 ] ] = value
				else:
					data[ path ] = value
			return ok( { "revision": 2 } )

		def remove( sent ):
			self.assertEqual( sent[ "fields" ] , [ "/runs/find" ] )
			del data[ "runs" ][ "find" ]
			return ok( {} )

		def called( sent ):
			if failing == sent[ "lambda" ]:
				return refuse( 400 , "no_video" )
			return ok( { "file": "the-file" , "title": "Week 3" } if sent[ "lambda" ] == "lambdas/fetch-video" else { "slides": 4 } )

		answers = {
			"docs.get": lambda _: ok( { "data": data } ) , "docs.set": set_fields , "docs.remove": remove ,
			"lambdas.call": called , "notices.send": lambda _: ok( {} ) , "run.cancelled": lambda _: ok( { "cancelled": False } ) ,
		}
		told = { "ready": "Ready" , "failed": "Failed" , "named": False }
		sent = { "video": DOC , "address": "https://example.org/a" , "run": RUN , "docs": True , "tell": told } | ( given or {} )
		answer , requests = lambdas.call( "from-link" , sent , answers=answers )
		return answer , requests , data

	def test_one_step_after_the_other( self ):
		answer , requests , data = self.run_it()
		self.assertEqual( answer , { "result": { "slides": 4 } } )
		fetch , find = [ one[ "input" ] for one in verbs( requests , "lambdas.call" ) ]
		self.assertEqual( fetch , {
			"lambda": "lambdas/fetch-video" , "input": { "address": "https://example.org/a" } ,
			"into": { "collection": "videos" , "doc": DOC } , "progress": [ 0 , 0.4 ] ,
		})
		self.assertEqual( find[ "docs" ] , { "videos": [ DOC ] } )
		self.assertEqual( find[ "input" ] , { "video": DOC , "run": RUN } )
		self.assertEqual( ( data[ "file" ] , data[ "title" ] ) , ( "the-file" , "Week 3" ) )
		[ notice ] = verbs( requests , "notices.send" )
		self.assertEqual( notice[ "input" ][ "title" ] , "Ready" )
		self.assertEqual( notice[ "input" ][ "link" ] , f"/video/{DOC}" )
		self.assertNotIn( "Week 3" , json.dumps( notice ) )

	def test_the_name_only_if_it_is_allowed( self ):
		_ , requests , _ = self.run_it( given={ "tell": { "ready": "Ready" , "failed": "Failed" , "named": True } } )
		self.assertEqual( verbs( requests , "notices.send" )[ 0 ][ "input" ][ "text" ] , "Week 3" )

	def test_a_title_of_the_person_stays( self ):
		self.assertEqual( self.run_it( { "title": "Mine" } )[ 2 ][ "title" ] , "Mine" )

	def test_a_video_that_is_there_is_not_fetched_again( self ):
		_ , requests , _ = self.run_it( { "file": "before" } )
		self.assertEqual( [ one[ "input" ][ "lambda" ] for one in verbs( requests , "lambdas.call" ) ] , [ "lambdas/find-slides" ] )

	def test_what_fails_is_told_and_gives_the_place_back( self ):
		for failing in ( "lambdas/fetch-video" , "lambdas/find-slides" ):
			answer , requests , data = self.run_it( failing=failing )
			self.assertEqual( answer[ "error" ][ "code" ] , "no_video" )
			self.assertEqual( data[ "runs" ] , {} )
			self.assertEqual( [ one[ "input" ][ "title" ] for one in verbs( requests , "notices.send" ) ] , [ "Failed" ] )

	def test_the_health_check( self ):
		self.assertEqual( lambdas.call( "from-link" , {} )[ 0 ] , { "result": {} } )


def load( name ):
	"""The program of a lambda as a module, for a test that has to change where it sends to."""
	folder = lambdas.LAMBDAS / name
	sys.path.insert( 0 , str( folder ) )
	for one in ( "host" , "runs" , "tell" ):
		sys.modules.pop( one , None )
	loader = importlib.machinery.SourceFileLoader( name.replace( "-" , "_" ) , str( folder / "main" ) )
	was , sys.dont_write_bytecode = sys.dont_write_bytecode , True
	try:
		made = importlib.util.module_from_spec( importlib.util.spec_from_loader( loader.name , loader ) )
		loader.exec_module( made )
	finally:
		sys.dont_write_bytecode = was
		sys.path.pop( 0 )
	return made


class ToGoogle( unittest.TestCase ):
	def send( self , answers , exports=True ):
		data = { "title": "Week 3" } | ( { "exports": { "pptx": { "file": "deck" } } } if exports else {} )
		lambda_ , changed = load( "to-google" ) , []
		host = lambdas.PretendHost( {} , files={ "deck": b"PK the slides" } , answers={
			"docs.get": lambda _: ok( { "data": data } ) , "services.token": lambda _: ok( { "token": "a-token" } ) ,
			"run.outside": lambda _: ok() , "run.progress": lambda _: ok() ,
			"docs.set": lambda sent: changed.append( sent[ "fields" ] ) or ok( {} ) ,
		})
		Thread( target=host.serve_forever , args=( 0.01 , ) , daemon=True ).start()
		with Served( answers ) as google , tempfile.TemporaryDirectory() as folder:
			if "/upload" in answers and answers[ "/upload" ][ 0 ] == 200:
				answers[ "/upload" ][ 1 ][ "Location" ] = f"{google.address}/place"
			lambda_.UPLOAD = f"{google.address}/upload"
			context = { "address": f"http://127.0.0.1:{host.server_port}/_host/api" , "key": "k" , "request_id": "r" , "action_id": "a" }
			try:
				answer = lambda_.send( lambda_.Host( context ) , DOC , folder )
			except lambda_.Failure as failure:
				answer = failure.error[ "code" ]
			finally:
				host.shutdown()
				host.server_close()
			return answer , google.got , changed

	def test_google_gets_the_file_and_the_doc_the_link( self ):
		link = "https://docs.google.com/presentation/d/one/edit"
		found = json.dumps( { "id": "one" , "webViewLink": link } ).encode()
		answer , got , changed = self.send( { "/upload": ( 200 , {} , b"" ) , "/place": ( 200 , {} , found ) } )
		self.assertEqual( answer , { "link": link , "of": "deck" } )
		self.assertEqual( changed , [ { "google": answer } ] )
		( _ , _ , headers , body ) , ( method , _ , _ , contents ) = got
		self.assertEqual( headers[ "Authorization" ] , "Bearer a-token" )
		self.assertEqual( json.loads( body ) , { "name": "Week 3" , "mimeType": "application/vnd.google-apps.presentation" } )
		self.assertEqual( ( method , contents ) , ( "PUT" , b"PK the slides" ) )

	def test_a_link_to_somewhere_else_is_not_taken( self ):
		found = json.dumps( { "id": "one" , "webViewLink": "https://evil.example.org/" } ).encode()
		answer , _ , _ = self.send( { "/upload": ( 200 , {} , b"" ) , "/place": ( 200 , {} , found ) } )
		self.assertEqual( answer[ "link" ] , "https://docs.google.com/presentation/d/one/edit" )

	def test_what_google_refuses( self ):
		for status , said , code in ( ( 401 , b"" , "refused" ) , ( 403 , b"storageQuotaExceeded" , "drive_full" ) , ( 500 , b"" , "google_failed" ) ):
			answer , _ , changed = self.send( { "/upload": ( status , {} , said ) } )
			self.assertEqual( ( answer , changed ) , ( code , [] ) )

	def test_without_a_file_nothing_is_sent( self ):
		answer , got , _ = self.send( {} , exports=False )
		self.assertEqual( ( answer , got ) , ( "no_file" , [] ) )


# The smallest pictures that Pillow reads need Pillow, which is only in the lambda's own packages.
DRAW = """
import io, sys
from PIL import Image
for number in range( 3 ):
	made = io.BytesIO()
	Image.new( "RGB" , ( 2400 , 1350 ) , ( 40 * number , 90 , 160 ) ).save( made , "JPEG" )
	sys.stdout.write( made.getvalue().hex() + "\\n" )
"""


class Site:
	"""A public site as the host keeps it: what is live, and what an update changes."""

	def __init__( self ):
		self.live , self.old , self.update , self.outside = {} , set() , None , 0

	def list( self , sent ):
		found = sorted( path for path in self.live if path.startswith( sent.get( "prefix" , "" ) ) and path > sent.get( "after" , "" ) )
		# Short pages, so that the lambda has to ask for the next one.
		return ok( { "items": [ { "path": path } for path in found[ :2 ] ] , "next": found[ 1 ] if len( found ) > 2 else None } )

	def begin( self , sent ):
		assert self.update is None and sent[ "site" ] == "slides"
		self.update = {}
		return ok( { "update": "one" , "address": "https://slides.example.org" } )

	def put( self , sent ):
		assert len( json.dumps( sent ) ) < 6_000_000
		for item in sent[ "items" ]:
			self.update[ item[ "path" ] ] = ( base64.b64decode( item[ "data" ] ) , item.get( "unlisted" , False ) )
		return ok()

	def remove( self , sent ):
		assert 1 <= len( sent[ "paths" ] ) <= 100
		self.update |= dict.fromkeys( sent[ "paths" ] )
		return ok()

	def finish( self , _ ):
		self.old |= set( self.live )
		self.live = { path: one for path , one in ( self.live | self.update ).items() if one }
		self.update = None
		return ok( { "version": 1 } )

	def cancel( self , _ ):
		self.update = None
		return ok()

	def forget( self , sent ):
		if any( path in self.live for path in sent[ "paths" ] ):
			return refuse( 400 , "not_possible" )
		self.old -= set( sent[ "paths" ] )
		return ok( { "versions": 1 } )

	def leave( self , _ ):
		self.outside += 1
		return ok()

	def answers( self ):
		return { f"sites.{name}": getattr( self , name ) for name in ( "list" , "begin" , "put" , "remove" , "finish" , "cancel" , "forget" ) } | { "run.outside": self.leave }


class Publishing( unittest.TestCase ):
	@classmethod
	def setUpClass( cls ):
		python = lambdas.program( "publish-slides" )[ 0 ]
		said = subprocess.run( [ python , "-c" , DRAW ] , capture_output=True , check=True , text=True ).stdout
		cls.files = { f"p{number}": bytes.fromhex( line ) for number , line in enumerate( said.split() ) }

	def setUp( self ):
		self.site = Site()

	def video( self , title="Week <3>" , **more ):
		slides = [ { "file": name , "at": 65 * number , "width": 2400 , "height": 1350 } for number , name in enumerate( self.files ) ]
		return { "title": title , "slides": slides } | more

	def publish( self , data , cancelled=False , **given ):
		def set_fields( sent ):
			data.update( sent[ "fields" ] )
			return ok( {} )

		def remove( sent ):
			for path in sent[ "fields" ]:
				data.pop( path[ 1: ] , None )
			return ok( {} )

		answers = self.site.answers() | {
			"docs.get": lambda _: ok( { "data": data } ) , "docs.set": set_fields , "docs.remove": remove ,
			"run.progress": lambda _: ok() , "run.cancelled": lambda _: ok( { "cancelled": cancelled } ) ,
		}
		return lambdas.call( "publish-slides" , { "video": DOC } | given , files=self.files , answers=answers )[ 0 ]

	def test_a_page_that_nobody_can_guess( self ):
		data = self.video( left_out=[ "p1" ] , crop={ "left": 0 , "top": 0 , "width": 0.5 , "height": 1 } )
		made = self.publish( data , texts={ "slide": "Folie {number} von {count}" , "language": "de" } )[ "result" ]
		self.assertEqual( data[ "site" ] , made )
		folder = made[ "folder" ]
		self.assertRegex( folder , r"^s/[\w-]{22}$" )
		self.assertEqual( made[ "address" ] , f"https://slides.example.org/{folder}/" )
		look = [ path for path in self.site.live if path.startswith( "look/" ) ]
		self.assertEqual( set( self.site.live ) , { f"{folder}/{name}" for name in ( "index.html" , "1.jpg" , "2.jpg" ) } | set( look ) )
		self.assertEqual( len( look ) , 2 )
		text , is_unlisted = self.site.live[ f"{folder}/index.html" ]
		text = text.decode()
		self.assertTrue( is_unlisted )
		self.assertIn( "<title>Week &lt;3&gt;</title>" , text )
		self.assertIn( '<html lang="de">' , text )
		self.assertIn( 'alt="Folie 2 von 2"' , text )
		self.assertIn( 'width="1200" height="1350"' , text )
		self.assertIn( "<time>2:10</time>" , text )
		for path in re.findall( r'(?:src|href)="/([^"]+)"' , text ):
			self.assertIn( path , self.site.live )
		self.assertEqual( self.site.outside , 1 )

	def test_again_at_the_same_address_and_what_is_left_out_goes( self ):
		data = self.video()
		first = self.publish( data )[ "result" ]
		data[ "left_out" ] = [ "p0" ]
		self.assertEqual( self.publish( data )[ "result" ][ "address" ] , first[ "address" ] )
		pictures = [ path for path in self.site.live if path.endswith( ".jpg" ) ]
		self.assertEqual( sorted( pictures ) , [ f"{first[ 'folder' ]}/{number}.jpg" for number in ( 1 , 2 ) ] )

	def test_the_first_page_belongs_to_the_last_one( self ):
		one , two = self.video( "One" ) , self.video( "Two" )
		self.publish( one , front=True )
		self.assertEqual( one[ "site" ][ "front_address" ] , "https://slides.example.org/" )
		self.publish( two , front=True )
		self.publish( one , down=True )
		self.assertIn( b"<title>Two</title>" , self.site.live[ "index.html" ][ 0 ] )
		self.assertEqual( len( [ path for path in self.site.live if path.startswith( "front/" ) ] ) , 1 )
		self.publish( two , front=False )
		self.assertNotIn( "index.html" , self.site.live )
		self.assertIn( f"{two[ 'site' ][ 'folder' ]}/index.html" , self.site.live )

	def test_taken_down_for_good( self ):
		data = self.video()
		self.publish( data , front=True )
		self.publish( data , down=True )
		self.assertNotIn( "site" , data )
		left = set( self.site.live ) | self.site.old
		self.assertTrue( all( path.startswith( "look/" ) for path in left ) , left )

	def test_what_stops_it( self ):
		self.assertEqual( self.publish( self.video( left_out=[ "p0" , "p1" , "p2" ] ) )[ "error" ][ "code" ] , "no_slides" )
		self.assertEqual( self.publish( self.video() , cancelled=True )[ "error" ][ "code" ] , "cancelled" )
		self.assertEqual( ( self.site.live , self.site.update ) , ( {} , None ) )

	def test_a_folder_from_the_doc_that_is_not_one( self ):
		data = self.video( site={ "folder": "s/../look" } )
		self.assertRegex( self.publish( data )[ "result" ][ "folder" ] , r"^s/[\w-]{22}$" )

	def test_the_health_check( self ):
		self.assertEqual( lambdas.call( "publish-slides" , {} )[ 0 ] , { "result": {} } )


if __name__ == "__main__":
	unittest.main()
