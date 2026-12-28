"""Tests of lambdas/export-slides, with generated pictures that are read back by other libraries than
those that wrote the files: pypdf for the PDF, and zipfile and ElementTree for the PowerPoint file.

The PowerPoint file is also checked against the ISO 29500 transitional schemas. They are not in this
repo: they are fetched once, at a fixed commit of python-pptx, into the cache of the tests.

The packages that only these tests need are in a virtual environment in the cache, as for lambdas.program.
"""

import hashlib
import io
import json
import math
import os
import re
import subprocess
import sys
import time
import unittest
import urllib.request
import zipfile
from datetime import datetime , timezone
from pathlib import Path
from xml.etree import ElementTree

CACHE = Path.home() / ".cache/projectlambda/tests"
PACKAGES = [ "lxml==6.2.1" , "pillow==13.0.0" , "pypdf==7.4.2" ]


def use_packages():
	"""Starts this file again in the virtual environment with the packages, which is made first."""
	place = CACHE / ( "export-slides-" + hashlib.sha256( "\n".join( PACKAGES ).encode() ).hexdigest() )
	if Path( sys.prefix ).resolve() == place.resolve():
		return
	if not ( place / "done" ).exists():
		subprocess.run( [ "python3" , "-m" , "venv" , "--clear" , place ] , check=True )
		subprocess.run( [ place / "bin/python3" , "-m" , "pip" , "install" , "--quiet" , *PACKAGES ] , check=True )
		( place / "done" ).touch()
	os.execv( place / "bin/python3" , [ str( place / "bin/python3" ) , *sys.argv ] )


if __name__ == "__main__":
	use_packages()

from lxml import etree  # noqa: E402
from PIL import Image  # noqa: E402
from pypdf import PdfReader  # noqa: E402

import lambdas  # noqa: E402

LAMBDA = "export-slides"
PDF = "application/pdf"
PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
JPEG = "image/jpeg"

# The schemas, at a commit of python-pptx whose folder spec/ISO-IEC-29500-4/xsd has the transitional ones.
SCHEMAS = "https://raw.githubusercontent.com/scanny/python-pptx/278b47b1dedd5b46ee84c286e77cdfb0bf4594be/spec/ISO-IEC-29500-4/xsd/"
CHECKSUMS = {
	"dml-chart.xsd": "41b93bd8857cc68b1e43be2806a872d736a9bdd6566900062d8fdb57d7bbb354" ,
	"dml-chartDrawing.xsd": "3fd0586f2637b98bb9886f0e0b67d89e1cc987c2d158cc7deb5f5b9890ced412" ,
	"dml-diagram.xsd": "29b254ee0d10414a8504b5a08149c7baec35a60d5ff607d6b3f492aa36815f40" ,
	"dml-lockedCanvas.xsd": "5cb76dabd8b97d1e9308a1700b90c20139be4d50792d21a7f09789f5cccd6026" ,
	"dml-main.xsd": "69c287b7dd079cdee2e76183d674c5fd173301c03b9816a90224781f9796975b" ,
	"dml-picture.xsd": "5d389d42befbebd91945d620242347caecd3367f9a3a7cf8d97949507ae1f53c" ,
	"pml.xsd": "dc855cb33bd7b83a0174d086a5bde167c860071d024b6fbbf5338ae613fa7c20" ,
	"shared-commonSimpleTypes.xsd": "8df6a1d927bbefb091a5233bd4e872f7992f62b4065fe1f129caf4fa5da68ad7" ,
	"shared-relationshipReference.xsd": "12264f3c03d738311cd9237d212f1c07479e70f0cbe1ae725d29b36539aef637" ,
}

# What the parts of python-pptx's own default template get wrong in the schema, and so do not come from
# this lambda. Each is a part of the package, the beginning of the message, and how often. Anything else
# that does not fit is a failure of the test.
KNOWN = {}

NAMESPACES = {
	"p": "http://schemas.openxmlformats.org/presentationml/2006/main" ,
	"a": "http://schemas.openxmlformats.org/drawingml/2006/main" ,
	"r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships" ,
	"rel": "http://schemas.openxmlformats.org/package/2006/relationships" ,
	"cp": "http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ,
	"dc": "http://purl.org/dc/elements/1.1/" ,
}

# The pages in the units of the file formats, written down here again to check the lambda: width and height.
EMU = {
	"16:9": ( 12192000 , 6858000 ) , "4:3": ( 9144000 , 6858000 ) ,
	"a4": ( 10692000 , 7560000 ) , "letter": ( 10058400 , 7772400 ) ,
}

COUNT , OUT = 40 , ( 3 , 17 , 18 )
# Slides 0 and 20 have these times: 5 seconds, and 1 hour, 6 minutes and 40 seconds.
AT = lambda number: 5 + 100 * number
# The part of each picture that is cut: a black strip on its left and a white one on its right.
CROP = { "left": 0.25 , "top": 0 , "width": 0.5 , "height": 1 }
# The shape of what is left: 320 by 360.
CUT = ( 320 , 360 )


def color_of( number ):
	return ( 6 * number + 10 , 250 - 6 * number , ( number * 37 ) % 256 )


def picture( number ):
	"""A JPEG of 640 by 360 that has a color of its own in the middle, between a black and a white strip."""
	image = Image.new( "RGB" , ( 640 , 360 ) , color_of( number ) )
	image.paste( ( 0 , 0 , 0 ) , ( 0 , 0 , 160 , 360 ) )
	image.paste( ( 255 , 255 , 255 ) , ( 480 , 0 , 640 , 360 ) )
	buffer = io.BytesIO()
	image.save( buffer , "JPEG" , quality=90 )
	return buffer.getvalue()


def close( found , wanted , by=12 ):
	return all( abs( one - other ) <= by for one , other in zip( found , wanted ) )


class Export:
	"""One run of the lambda against a doc, and everything it did, in the order that it did it."""

	def __init__( self , given , data , files=None , existing=None , missing=() , broken=() , delay=0 , cancel=False ):
		self.data , self.events , self.told , self.deleted = json.loads( json.dumps( data ) ) , [] , [] , []
		self.existing , self.missing , self.broken = dict( existing or {} ) , set( missing ) , set( broken )
		self.delay , self.cancel , self.failing , self.written = delay , cancel , False , {}
		answers = self.verbs = {
			"docs.get": lambda _: self.give( { "id": "v" , "revision": 1 , "data": self.data } ) ,
			"docs.set": self.set ,
			"docs.remove": self.remove ,
			"docs.batch": self.batch ,
			"files.list": self.list ,
			"files.delete": self.delete ,
			"run.progress": self.progress ,
			"run.cancelled": lambda _: self.give( { "cancelled": bool( self.written ) if cancel == "late" else cancel } ) ,
		}
		try:
			self.answer , self.requests = lambdas.call(
				LAMBDA , given , time=300 , answers=answers , files=files or {} , written=self.written ,
			)
		except AssertionError as error:
			self.answer = { "crashed": str( error ) }

	def give( self , result ):
		return 200 , { "result": result or {} }

	def fail( self , status , code ):
		return status , { "error": { "code": code , "message": "No." } }

	def progress( self , given ):
		self.told.append( given )
		if self.delay:
			import time
			time.sleep( self.delay )
		return self.give( None )

	def set( self , given ):
		if self.failing:
			return self.fail( 500 , "host_failed" )
		for path , value in given[ "fields" ].items():
			names = [ name.replace( "~1" , "/" ).replace( "~0" , "~" ) for name in path[ 1: ].split( "/" ) ] if path.startswith( "/" ) else [ path ]
			where = self.data
			for name in names[ :-1 ]:
				where = where.setdefault( name , {} )
				if not isinstance( where , dict ):
					return self.fail( 400 , "bad_request" )
			where[ names[ -1 ] ] = value
		self.events.append( ( "set" , given[ "fields" ] ) )
		return self.give( None )

	def remove( self , given ):
		for path in given[ "fields" ]:
			*names , last = [ name.replace( "~1" , "/" ).replace( "~0" , "~" ) for name in path[ 1: ].split( "/" ) ]
			where = self.data
			for name in names:
				where = where.get( name , {} )
			where.pop( last , None )
		self.events.append( ( "remove" , given[ "fields" ] ) )
		return self.give( None )

	def batch( self , given ):
		for change in given[ "changes" ]:
			self.verbs[ change[ "verb" ] ]( change[ "input" ] )
		return self.give( { "results": [ {} for _ in given[ "changes" ] ] } )

	def delete( self , given ):
		file = given[ "file" ]
		self.events.append( ( "delete" , file , given.get( "for_good" ) ) )
		if file in self.broken:
			return self.fail( 500 , "host_failed" )
		if file in self.missing or file in self.deleted:
			return self.fail( 404 , "no_file" )
		self.deleted.append( file )
		return self.give( None )

	def list( self , given ):
		there = { name: about[ "type" ] for name , ( about , _ ) in self.written.items() } | self.existing
		return self.give( { "items": [ { "id": name , "type": kind } for name , kind in there.items() if name not in self.deleted ] } )

	def made( self ):
		"""Gives the name, the type and the contents of the one file that the run saved."""
		( about , contents ) , = self.written.values()
		return about , contents

	def slides( self ):
		"""Gives what the slides were, to look for them in the file."""
		return [ number for number in range( COUNT ) if number not in OUT ]


def slides( count=COUNT ):
	return [ { "at": AT( number ) , "taken": AT( number ) + 1.5 , "file": f"s{number}" , "width": 640 , "height": 360 } for number in range( count ) ]


def files_of( count=COUNT ):
	return { f"s{number}": picture( number ) for number in range( count ) }


def lecture( **more ):
	return { "title": "A lecture" , "slides": slides() , "left_out": [ f"s{number}" for number in OUT ] , "crop": CROP } | more


FILES = None


def files():
	global FILES
	FILES = FILES or files_of()
	return FILES


def run( kind , size=None , data=None , given=None , **options ):
	given = { "video": "v" , "kind": kind } | ( { "size": size } if size else {} ) | ( given or {} )
	return Export( given , lecture() if data is None else data , files=files() , **options )


# Reading the PDF.

def read_pdf( contents ):
	"""Gives for each page its size in points, where its picture is on it (from the top left, in points),
	and the JPEG."""
	reader , found = PdfReader( io.BytesIO( contents ) ) , []
	for page in reader.pages:
		width , height = float( page.mediabox.width ) , float( page.mediabox.height )
		numbers = re.fullmatch( rb"q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm /Im0 Do Q" , page.get_contents().get_data() )
		wide , high , left , bottom = ( float( number ) for number in numbers.groups() )
		image = page[ "/Resources" ][ "/XObject" ][ "/Im0" ].get_object()
		found.append( ( ( width , height ) , ( left , height - bottom - high , wide , high ) , image.get_data() ) )
	return reader , found


# Reading the PowerPoint file.

def tree( package , name ):
	return ElementTree.fromstring( package.read( name ) )


def related( package , name ):
	"""Gives the targets of the relationships of a part, by their ID and type, as names of parts."""
	folder , file = name.rsplit( "/" , 1 )
	found = {}
	for one in tree( package , f"{folder}/_rels/{file}.rels" ):
		target = one.get( "Target" )
		part = target.lstrip( "/" ) if target.startswith( "/" ) else os.path.normpath( f"{folder}/{target}" )
		found[ one.get( "Id" ) ] = ( one.get( "Type" ).rsplit( "/" , 1 )[ 1 ] , part )
	return found


def read_pptx( contents ):
	"""Gives the size of the slides, and for each slide: where its picture is, the picture, the notes,
	and its alt text."""
	package = zipfile.ZipFile( io.BytesIO( contents ) )
	deck = tree( package , "ppt/presentation.xml" )
	size = deck.find( "p:sldSz" , NAMESPACES )
	found , deck_parts = [] , related( package , "ppt/presentation.xml" )
	for one in deck.find( "p:sldIdLst" , NAMESPACES ):
		name = deck_parts[ one.get( f"{{{NAMESPACES[ 'r' ]}}}id" ) ][ 1 ]
		slide , parts = tree( package , name ) , related( package , name )
		pictures = slide.findall( ".//p:pic" , NAMESPACES )
		assert len( pictures ) == 1 , name
		where = pictures[ 0 ].find( ".//a:xfrm" , NAMESPACES )
		box = [ int( where.find( "a:off" , NAMESPACES ).get( "x" ) ) , int( where.find( "a:off" , NAMESPACES ).get( "y" ) ) ,
			int( where.find( "a:ext" , NAMESPACES ).get( "cx" ) ) , int( where.find( "a:ext" , NAMESPACES ).get( "cy" ) ) ]
		blip = pictures[ 0 ].find( ".//a:blip" , NAMESPACES ).get( f"{{{NAMESPACES[ 'r' ]}}}embed" )
		notes = [ part for kind , part in parts.values() if kind == "notesSlide" ]
		text = "".join( tree( package , notes[ 0 ] ).itertext() ) if notes else None
		alt = pictures[ 0 ].find( "p:nvPicPr/p:cNvPr" , NAMESPACES ).get( "descr" )
		found.append( ( box , package.read( parts[ blip ][ 1 ] ) , text , alt ) )
	return package , ( int( size.get( "cx" ) ) , int( size.get( "cy" ) ) ) , found


def seen( contents ):
	"""A JPEG as its size and the colors of three of its places."""
	with Image.open( io.BytesIO( contents ) ) as image:
		image = image.convert( "RGB" )
		return image.size , [ image.getpixel( ( x , y ) ) for x , y in ( ( 1 , 1 ) , ( image.width // 2 , image.height // 2 ) , ( image.width - 2 , image.height - 2 ) ) ]


def placed( picture_size , page ):
	"""Where a picture goes on a page: in the middle, and not stretched, and the whole page if it is
	of the same shape. Written again, as a check of the lambda."""
	( width , height ) , ( across , down ) = picture_size , page
	if abs( width * down - height * across ) <= 0.01 * height * across:
		return 0 , 0 , across , down
	if width * down > height * across:
		return 0 , ( down - across * height / width ) / 2 , across , across * height / width
	return ( across - down * width / height ) / 2 , 0 , down * width / height , down


class Checks( unittest.TestCase ):
	def is_picture( self , contents , number , cut ):
		"""A picture of a slide: of the size of the cut or the whole, and in the color of its slide."""
		( width , height ) , colors = seen( contents )
		self.assertEqual( ( width , height ) , CUT if cut else ( 640 , 360 ) )
		if cut:
			# Neither strip is in it.
			self.assertTrue( all( close( found , color_of( number ) ) for found in colors ) , ( number , colors ) )
		else:
			self.assertEqual( [ colors[ 0 ] , colors[ 2 ] ] , [ ( 0 , 0 , 0 ) , ( 255 , 255 , 255 ) ] )
			self.assertTrue( close( colors[ 1 ] , color_of( number ) ) )

	def is_time( self , number ):
		seconds = AT( number )
		return f"{seconds // 3600}:{seconds % 3600 // 60:02}:{seconds % 60:02}" if seconds >= 3600 else f"{seconds // 60}:{seconds % 60:02}"


class Both( Checks ):
	def test_the_slides_that_are_wanted_are_on_pages_of_the_right_size_and_shape( self ):
		for kind in ( "pdf" , "pptx" ):
			with self.subTest( kind=kind ):
				export = run( kind )
				self.assertEqual( export.answer[ "result" ][ "pages" ] , 37 )
				about , contents = export.made()
				self.assertEqual( about , { "collection": "videos" , "doc": "v" , "name": f"A lecture.{kind}" , "type": PDF if kind == "pdf" else PPTX } )
				self.assertEqual( export.answer[ "result" ][ "file" ] , next( iter( export.written ) ) )
				wanted = export.slides()
				# The pages have the shape of what is left of the pictures, 13.333 inches wide.
				page = ( 12192000 , 13716000 )
				if kind == "pdf":
					reader , found = read_pdf( contents )
					self.assertEqual( len( found ) , 37 )
					for ( size , box , jpeg ) , number in zip( found , wanted ):
						self.assertEqual( size , ( 960 , 1080 ) )
						self.assertTrue( all( abs( one - other ) < 0.01 for one , other in zip( box , ( 0 , 0 , 960 , 1080 ) ) ) , box )
						self.is_picture( jpeg , number , True )
					self.assertEqual( reader.metadata.title , "A lecture" )
				else:
					package , size , found = read_pptx( contents )
					self.assertEqual( size , page )
					self.assertEqual( len( found ) , 37 )
					for ( box , jpeg , _ , _ ) , number in zip( found , wanted ):
						self.assertEqual( box , [ 0 , 0 , *page ] )
						self.is_picture( jpeg , number , True )
					self.assertEqual( len( [ name for name in package.namelist() if re.fullmatch( r"ppt/slides/slide\d+\.xml" , name ) ] ) , 37 )

	def test_the_doc_names_the_file_and_the_result_says_what_it_is( self ):
		for kind in ( "pdf" , "pptx" ):
			with self.subTest( kind=kind ):
				export = run( kind )
				file = export.answer[ "result" ][ "file" ]
				entry = export.data[ "exports" ][ kind ]
				self.assertEqual( set( entry ) , { "file" , "pages" , "size" , "made_at" } )
				self.assertEqual( ( entry[ "file" ] , entry[ "pages" ] , entry[ "size" ] ) , ( file , 37 , "picture" ) )
				self.assertRegex( entry[ "made_at" ] , r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ" )
				self.assertEqual( export.events , [ ( "set" , { f"/exports/{kind}": entry } ) ] )

	def test_without_a_crop_the_jpegs_are_in_the_files_as_they_were( self ):
		for kind in ( "pdf" , "pptx" ):
			for crop in ( None , "missing" ):
				with self.subTest( kind=kind , crop=crop ):
					data = lecture( crop=crop )
					if crop == "missing":
						del data[ "crop" ]
					export = run( kind , data=data )
					_ , contents = export.made()
					found = read_pdf( contents )[ 1 ] if kind == "pdf" else [ ( None , None , jpeg ) for _ , jpeg , _ , _ in read_pptx( contents )[ 2 ] ]
					self.assertEqual( [ jpeg for _ , _ , jpeg in found ] , [ files()[ f"s{number}" ] for number in export.slides() ] )
					if kind == "pdf":
						self.assertTrue( all( size == ( 960 , 540 ) and box == ( 0 , 0 , 960 , 540 ) for size , box , _ in found ) )

	def test_a_crop_that_is_not_one_is_ignored_and_one_that_is_too_large_is_cut_to_the_picture( self ):
		whole = [ { "left": -1 , "top": -2 , "width": 9 , "height": 9 } , { "left": 0 , "top": 0 , "width": 1 , "height": 1 } ]
		none = [
			"a" , 3 , [ 0 , 0 , 1 , 1 ] , {} , { "left": 0 , "top": 0 , "width": 1 } , { "left": "0" , "top": 0 , "width": 1 , "height": 1 } ,
			{ "left": 0.3 , "top": 0 , "width": 0.04 , "height": 1 } , { "left": 0 , "top": 0.98 , "width": 1 , "height": 0.5 } ,
			{ "left": float( "nan" ) , "top": 0 , "width": 1 , "height": 1 } , { "left": 0 , "top": 0 , "width": float( "inf" ) , "height": 1 } ,
			{ "left": True , "top": 0 , "width": 1 , "height": 1 } , { "left": None , "top": 0 , "width": 1 , "height": 1 } ,
		]
		for crop in whole + none:
			with self.subTest( crop=crop ):
				export = run( "pdf" , data=lecture( crop=crop ) )
				found = read_pdf( export.made()[ 1 ] )[ 1 ]
				self.assertEqual( [ jpeg for _ , _ , jpeg in found ] , [ files()[ f"s{number}" ] for number in export.slides() ] )
		# A slice of the picture that is just large enough.
		export = run( "pdf" , data=lecture( crop={ "left": 0.25 , "top": 0 , "width": 0.5 , "height": 0.05 } ) )
		( size , _ ) , = [ seen( jpeg ) for _ , _ , jpeg in read_pdf( export.made()[ 1 ] )[ 1 ][ :1 ] ] 
		self.assertEqual( size , ( 320 , 18 ) )
		# One that sticks out is cut to the picture: 160 to 640 by the whole height.
		export = run( "pdf" , data=lecture( crop={ "left": 0.25 , "top": -1 , "width": 5 , "height": 9 } ) )
		self.assertEqual( seen( read_pdf( export.made()[ 1 ] )[ 1 ][ 0 ][ 2 ] )[ 0 ] , ( 480 , 360 ) )

	def test_every_size_has_its_page_and_the_picture_is_in_the_middle_and_not_stretched( self ):
		for size , emu in EMU.items():
			for kind in ( "pdf" , "pptx" ):
				for crop in ( CROP , None ):
					with self.subTest( size=size , kind=kind , crop=bool( crop ) ):
						export = run( kind , size , data=lecture( crop=crop ) )
						self.assertEqual( export.data[ "exports" ][ kind ][ "size" ] , size )
						shape = CUT if crop else ( 640 , 360 )
						_ , contents = export.made()
						if kind == "pdf":
							page = ( emu[ 0 ] / 12700 , emu[ 1 ] / 12700 )
							for found , box , jpeg in read_pdf( contents )[ 1 ]:
								self.assertTrue( all( abs( one - other ) < 0.01 for one , other in zip( found , page ) ) , found )
								self.assertTrue( all( abs( one - other ) < 0.01 for one , other in zip( box , placed( shape , page ) ) ) , ( box , placed( shape , page ) ) )
								self.assertEqual( seen( jpeg )[ 0 ] , shape )
						else:
							_ , page , found = read_pptx( contents )
							self.assertEqual( page , emu )
							for box , jpeg , _ , _ in found:
								self.assertTrue( all( abs( one - other ) <= 1 for one , other in zip( box , placed( shape , page ) ) ) , ( box , placed( shape , page ) ) )
								self.assertEqual( seen( jpeg )[ 0 ] , shape )

	def test_the_picture_size_follows_the_first_picture_and_is_kept_inside_what_powerpoint_takes( self ):
		for shape , page in ( ( ( 640 , 360 ) , ( 12192000 , 6858000 ) ) , ( ( 300 , 600 ) , ( 12192000 , 24384000 ) ) , ( ( 1000 , 10 ) , ( 12192000 , 914400 ) ) ):
			with self.subTest( shape=shape ):
				buffer = io.BytesIO()
				Image.new( "RGB" , shape , ( 9 , 99 , 199 ) ).save( buffer , "JPEG" )
				for kind in ( "pdf" , "pptx" ):
					export = Export( { "video": "v" , "kind": kind , "size": "picture" } , { "slides": slides( 2 ) } , files={ "s0": buffer.getvalue() , "s1": picture( 1 ) } )
					_ , contents = export.made()
					if kind == "pdf":
						self.assertEqual( read_pdf( contents )[ 1 ][ 0 ][ 0 ] , ( page[ 0 ] / 12700 , page[ 1 ] / 12700 ) )
					else:
						self.assertEqual( read_pptx( contents )[ 1 ] , page )

	def test_the_notes_and_alt_texts_have_the_times_and_the_files_have_no_personal_details( self ):
		package , _ , found = read_pptx( run( "pptx" ).made()[ 1 ] )
		for ( _ , _ , text , alt ) , number in zip( found , run( "pptx" ).slides() ):
			self.assertEqual( text.strip() , f"Time in the video: {self.is_time( number )}" )
			self.assertTrue( alt.startswith( "Slide " ) and alt.endswith( f", at {self.is_time( number )}" ) , alt )
		self.assertIn( "0:05" , found[ 0 ][ 2 ] )
		self.assertIn( "Time in the video: 1:00:05" , [ one[ 2 ].strip() for one in found ] )
		self.assertEqual( [ one[ 3 ].split( "," )[ 0 ] for one in found ] , [ f"Slide {number}" for number in range( 1 , 38 ) ] )
		core = tree( package , "docProps/core.xml" )
		self.assertEqual( core.find( "dc:title" , NAMESPACES ).text , "A lecture" )
		for name in ( "dc:creator" , "cp:lastModifiedBy" ):
			self.assertFalse( core.find( name , NAMESPACES ).text )
		everything = b"".join( package.read( name ) for name in package.namelist() if name.endswith( ( ".xml" , ".rels" ) ) )
		for word in ( b"Steve" , b"Canny" , b"python-pptx" , b"/Users/" , b"@" ):
			self.assertNotIn( word , everything )
		_ , pdf = run( "pdf" ).made()
		for word in ( b"/Author" , b"/Creator" , b"/Users/" ):
			self.assertNotIn( word , pdf )

	def test_a_slide_with_no_time_has_none_in_its_notes( self ):
		data = lecture( slides=[ { "file": "s1" } , { "file": "s2" , "at": "soon" } , { "file": "s4" , "at": -3 } ] , left_out=None )
		_ , _ , found = read_pptx( run( "pptx" , data=data ).made()[ 1 ] )
		self.assertEqual( [ ( one[ 2 ] , one[ 3 ] ) for one in found ] , [ ( "Slide 1" , "Slide 1" ) , ( "Slide 2" , "Slide 2" ) , ( "Slide 3" , "Slide 3" ) ] )


class Doc( Checks ):
	def test_nothing_left_is_an_error_and_nothing_is_saved( self ):
		every = [ f"s{number}" for number in range( COUNT ) ]
		cases = [ lecture( left_out=every ) , { "title": "x" } , { "slides": [] } , { "slides": "all" } , { "slides": [ 1 , None , {} , { "file": 3 } , { "file": None } ] } , { "slides": { "file": "s1" } } , {} ]
		for data in cases:
			with self.subTest( data=str( data )[ :60 ] ):
				export = run( "pdf" , data=data , existing={ "orphan": PDF } )
				self.assertEqual( export.answer , { "error": { "status": 400 , "code": "no_slides" , "message": "There are no slides to export." } } )
				self.assertEqual( ( export.written , [ one for one in export.events if one[ 0 ] == "set" ] ) , ( {} , [] ) )

	def test_bad_slides_are_skipped_and_the_other_fields_may_be_wrong_too( self ):
		cases = [
			lecture( slides=[ 7 , "s1" , None , [] , { "at": 3 } , { "file": 5 } , *slides()[ 1: ] ] , left_out=[ 3 , None , "s0" , {} ] + [ f"s{number}" for number in OUT ] ) ,
			lecture( left_out="s5" , slides=slides()[ :5 ] ) ,
			lecture( exports=[] , title=[ "a" ] ) ,
			lecture( exports={ "pdf": "old" , "pptx": { "file": 9 } } , title=None ) ,
		]
		for number , data in enumerate( cases ):
			with self.subTest( case=number ):
				export = run( "pptx" , data=data )
				self.assertIn( "result" , export.answer , export.answer )
				self.assertEqual( export.answer[ "result" ][ "pages" ] , len( read_pptx( export.made()[ 1 ] )[ 2 ] ) )
		self.assertEqual( run( "pdf" , data=cases[ 0 ] ).answer[ "result" ][ "pages" ] , 36 )
		self.assertEqual( run( "pdf" , data=cases[ 1 ] ).answer[ "result" ][ "pages" ] , 5 )
		for data in ( cases[ 2 ] , cases[ 3 ] ):
			export = run( "pdf" , data=data )
			self.assertEqual( export.data[ "exports" ][ "pdf" ][ "file" ] , export.answer[ "result" ][ "file" ] )

	def test_the_input_is_checked( self ):
		for given , code in (
			( { "video": "v" } , "bad_kind" ) , ( { "video": "v" , "kind": "doc" } , "bad_kind" ) , ( { "video": "v" , "kind": None } , "bad_kind" ) ,
			( { "video": "v" , "kind": "pdf" , "size": "a3" } , "bad_size" ) , ( { "video": "v" , "kind": "pdf" , "size": 4 } , "bad_size" ) ,
			( { "video": None , "kind": "pdf" } , "bad_video" ) , ( { "video": 5 , "kind": "pdf" } , "bad_video" ) , ( { "video": "" , "kind": "pdf" } , "bad_video" ) ,
		):
			with self.subTest( given=given ):
				export = Export( given , lecture() , files=files() )
				self.assertEqual( export.answer[ "error" ][ "code" ] , code )
				self.assertEqual( export.answer[ "error" ][ "status" ] , 400 )
				self.assertEqual( ( export.written , export.events ) , ( {} , [] ) )
		# A size of null is the default.
		export = Export( { "video": "v" , "kind": "pdf" , "size": None } , lecture() , files=files() )
		self.assertEqual( export.data[ "exports" ][ "pdf" ][ "size" ] , "picture" )

	def test_a_picture_that_cannot_be_read_is_an_error_and_nothing_is_saved( self ):
		for contents in ( b"" , b"Not a picture." , picture( 1 )[ :40 ] ):
			with self.subTest( length=len( contents ) ):
				export = Export( { "video": "v" , "kind": "pdf" } , { "slides": slides( 3 ) } , files={ "s0": picture( 0 ) , "s1": contents , "s2": picture( 2 ) } )
				self.assertEqual( export.answer[ "error" ][ "code" ] , "bad_picture" )
				self.assertEqual( ( export.written , export.events ) , ( {} , [] ) )

	def test_another_picture_format_is_made_into_a_jpeg_and_a_grey_one_stays_as_it_is( self ):
		buffer = io.BytesIO()
		Image.new( "RGBA" , ( 64 , 36 ) , ( 10 , 20 , 30 , 128 ) ).save( buffer , "PNG" )
		grey = io.BytesIO()
		Image.new( "L" , ( 64 , 36 ) , 90 ).save( grey , "JPEG" )
		files = { "s0": buffer.getvalue() , "s1": grey.getvalue() }
		for kind in ( "pdf" , "pptx" ):
			with self.subTest( kind=kind ):
				export = Export( { "video": "v" , "kind": kind } , { "slides": slides( 2 ) } , files=files )
				_ , contents = export.made()
				found = [ jpeg for _ , _ , jpeg in read_pdf( contents )[ 1 ] ] if kind == "pdf" else [ one[ 1 ] for one in read_pptx( contents )[ 2 ] ]
				self.assertEqual( found[ 1 ] , grey.getvalue() )
				with Image.open( io.BytesIO( found[ 0 ] ) ) as image:
					self.assertEqual( ( image.format , image.size ) , ( "JPEG" , ( 64 , 36 ) ) )

	def test_a_missing_parent_is_made_and_one_that_is_no_object_is_replaced( self ):
		export = run( "pdf" , data=lecture() )
		self.assertEqual( list( export.events[ 0 ][ 1 ] ) , [ "/exports/pdf" ] )
		self.assertEqual( list( export.data[ "exports" ] ) , [ "pdf" ] )
		old = { "file": "o" , "pages" : 3 , "size": "a4" , "made_at": "2026-01-01T00:00:00Z" }
		export = run( "pptx" , data=lecture( exports={ "pdf": old } ) )
		self.assertEqual( export.data[ "exports" ][ "pdf" ] , old )
		self.assertEqual( export.data[ "exports" ][ "pptx" ][ "file" ] , export.answer[ "result" ][ "file" ] )
		for wrong in ( None , "no" , [ 1 ] , 4 ):
			with self.subTest( exports=wrong ):
				export = run( "pdf" , data=lecture( exports=wrong ) )
				self.assertEqual( list( export.data[ "exports" ] ) , [ "pdf" ] )
				self.assertEqual( export.data[ "exports" ][ "pdf" ][ "file" ] , export.answer[ "result" ][ "file" ] )

	def test_titles_make_safe_names_and_stay_whole_inside_the_file( self ):
		titles = {
			"a/b\\c: d*e?f\"g<h>i|j": "a_b_c_ d_e_f_g_h_i_j" ,
			"Lecture \"2\": it's 50% done" : "Lecture _2__ it's 50% done" ,
			"../../etc/passwd": "_.._etc_passwd" ,
			"..": "Slides" ,
			"   ": "Slides" , "": "Slides" ,
			"Vorlesung \U0001F4DA\U0001F680 \u00fcber \u00dfeta": "Vorlesung \U0001F4DA\U0001F680 \u00fcber \u00dfeta" ,
			"\u05e9\u05d9\u05e2\u05d5\u05e8 \u05d1\u05de\u05ea\u05de\u05d8\u05d9\u05e7\u05d4 \u0645\u062d\u0627\u0636\u0631\u0629": "\u05e9\u05d9\u05e2\u05d5\u05e8 \u05d1\u05de\u05ea\u05de\u05d8\u05d9\u05e7\u05d4 \u0645\u062d\u0627\u0636\u0631\u0629" ,
			"evil\u202etxt.exe": "evil_txt.exe" ,
			"tab\there\nand\x00nul": "tab here and nul" ,
			"x" * 300: "x" * 100 ,
			"lone \ud800 surrogate": None ,
		}
		for title , name in titles.items():
			for kind in ( "pdf" , "pptx" ):
				with self.subTest( title=title[ :30 ] , kind=kind ):
					export = run( kind , data=lecture( title=title ) )
					about , contents = export.made()
					if name is not None:
						self.assertEqual( about[ "name" ] , f"{name}.{kind}" )
					self.assertNotRegex( about[ "name" ] , r"[/\\:*?\"<>|\x00-\x1f\u202a-\u202e]" )
					self.assertTrue( about[ "name" ].endswith( f".{kind}" ) and len( about[ "name" ] ) <= 105 )
					inside = ( PdfReader( io.BytesIO( contents ) ).metadata.title if kind == "pdf"
						else tree( zipfile.ZipFile( io.BytesIO( contents ) ) , "docProps/core.xml" ).find( "dc:title" , NAMESPACES ).text )
					plain = " ".join( re.sub( "[\x00-\x1f\ud800]" , " " , title ).split() )[ :200 ].strip()
					if name is not None:
						self.assertEqual( inside , plain or "Slides" )
					else:
						self.assertEqual( inside , "lone ? surrogate" )

	def test_a_title_that_is_not_a_text_is_slides( self ):
		for title in ( None , 5 , [ "a" ] , {} ):
			with self.subTest( title=title ):
				export = run( "pdf" , data=lecture( title=title ) )
				self.assertEqual( export.made()[ 0 ][ "name" ] , "Slides.pdf" )
		data = lecture()
		del data[ "title" ]
		self.assertEqual( run( "pptx" , data=data ).made()[ 0 ][ "name" ] , "Slides.pptx" )


class Files( Checks ):
	def test_the_old_export_is_deleted_for_good_only_after_the_doc_names_the_new_one( self ):
		for kind in ( "pdf" , "pptx" ):
			with self.subTest( kind=kind ):
				mime = PDF if kind == "pdf" else PPTX
				old = { "file": "old" , "pages": 2 , "size": "picture" , "made_at": "2026-01-01T00:00:00Z" }
				other = { "file": "other" , "pages": 2 , "size": "picture" , "made_at": "2026-01-01T00:00:00Z" }
				data = lecture( exports={ "pdf": old , "pptx": old } | { "pdf" if kind == "pptx" else "pptx": other } )
				export = run( kind , data=data , existing={ "old": mime , "other": PPTX if kind == "pdf" else PDF } )
				new = export.answer[ "result" ][ "file" ]
				self.assertEqual( [ one[ 0 ] for one in export.events ] , [ "set" , "delete" ] )
				self.assertEqual( export.events[ 1 ] , ( "delete" , "old" , True ) )
				self.assertEqual( export.data[ "exports" ][ kind ][ "file" ] , new )
				self.assertEqual( export.data[ "exports" ][ "pdf" if kind == "pptx" else "pptx" ] , other )
				self.assertEqual( export.deleted , [ "old" ] )

	def test_an_orphan_of_a_broken_run_is_deleted_for_good_before_the_new_file_and_nothing_else_is( self ):
		old = { "file": "old" , "pages": 2 , "size": "picture" , "made_at": "2026-01-01T00:00:00Z" }
		existing = { "old": PDF , "orphan1": PDF , "orphan2": PDF , "slide": JPEG , "wrong-kind": PPTX , "named-by-pptx": PDF , "no-type": None }
		data = lecture( exports={ "pdf": old , "pptx": { "file": "named-by-pptx" } } )
		export = run( "pdf" , data=data , existing=existing )
		self.assertEqual( export.answer[ "result" ][ "pages" ] , 37 )
		self.assertEqual( export.events , [ ( "delete" , "orphan1" , True ) , ( "delete" , "orphan2" , True ) , ( "set" , export.events[ 2 ][ 1 ] ) , ( "delete" , "old" , True ) ] )
		# The run before had no entry at all, so everything of its kind is an orphan.
		export = run( "pptx" , data=lecture() , existing={ "orphan": PPTX , "orphan-pdf": PDF } )
		self.assertEqual( [ one[ :2 ] for one in export.events ] , [ ( "delete" , "orphan" ) , ( "set" , export.events[ 1 ][ 1 ] ) ] )
		# With no slides it is cleaned up too, and nothing is made.
		export = run( "pdf" , data={ "slides": [] } , existing={ "orphan": PDF } )
		self.assertEqual( ( export.deleted , export.written ) , ( [ "orphan" ] , {} ) )

	def test_a_file_that_is_gone_or_cannot_be_deleted_does_not_stop_the_export( self ):
		old = { "file": "old" , "pages": 2 , "size": "picture" , "made_at": "2026-01-01T00:00:00Z" }
		for kind in ( { "missing": [ "old" , "orphan" ] } , { "broken": [ "old" , "orphan" ] } ):
			with self.subTest( kind=kind ):
				export = run( "pdf" , data=lecture( exports={ "pdf": old } ) , existing={ "old": PDF , "orphan": PDF } , **kind )
				self.assertEqual( export.answer[ "result" ][ "pages" ] , 37 )
				self.assertEqual( export.data[ "exports" ][ "pdf" ][ "file" ] , export.answer[ "result" ][ "file" ] )
				self.assertEqual( [ one[ 1 ] for one in export.events if one[ 0 ] == "delete" ] , [ "orphan" , "old" ] )

	def test_the_old_export_is_not_deleted_when_the_doc_could_not_get_the_new_one( self ):
		old = { "file": "old" , "pages": 2 , "size": "picture" , "made_at": "2026-01-01T00:00:00Z" }
		export = Export( { "video": "v" , "kind": "pdf" } , lecture( exports={ "pdf": old } ) , files=files() , existing={ "old": PDF } , broken=[ "old" ] )
		self.assertEqual( export.data[ "exports" ][ "pdf" ] , export.data[ "exports" ][ "pdf" ] )
		# A doc that refuses the change: the new file goes, the old one stays.
		export = Export.__new__( Export )
		export.failing = True
		failing = Export.set
		fails = []

		def set_failing( self , given ):
			fails.append( given )
			return self.fail( 500 , "host_failed" )

		Export.set = set_failing
		try:
			export = run( "pdf" , data=lecture( exports={ "pdf": old } ) , existing={ "old": PDF } )
		finally:
			Export.set = failing
		self.assertEqual( export.answer[ "error" ][ "code" ] , "host_failed" )
		self.assertEqual( export.deleted , list( export.written ) )
		self.assertEqual( [ one[ :3 ] for one in export.events ] , [ ( "delete" , name , True ) for name in export.written ] )
		self.assertNotIn( "old" , export.deleted )
		self.assertEqual( export.data[ "exports" ][ "pdf" ] , old )

	def test_progress_is_told_in_order_and_a_cancelled_run_saves_nothing( self ):
		export = Export( { "video": "v" , "kind": "pptx" } , { "slides": slides( 3 ) } , files=files_of() , delay=1.1 )
		done = [ one[ "done" ] for one in export.told ]
		self.assertEqual( done , sorted( done ) )
		self.assertTrue( 0 <= done[ 0 ] and done[ -1 ] < 1 )
		texts = [ one[ "text" ] for one in export.told ]
		self.assertEqual( texts[ 0 ] , "loading" )
		self.assertEqual( texts , sorted( texts , key=[ "loading" , "writing" ].index ) )
		self.assertIn( "writing" , texts )
		export = run( "pdf" , cancel=True , existing={ "orphan": PDF } )
		self.assertEqual( export.answer , { "result": { "pages": 0 } } )
		self.assertEqual( ( export.written , [ one for one in export.events if one[ 0 ] == "set" ] ) , ( {} , [] ) )

	def test_one_that_is_cancelled_once_its_file_is_written_deletes_that( self ):
		old = { "file": "old" , "pages": 1 , "size": "picture" , "made_at": "2026-12-01T00:00:00Z" }
		export = run( "pdf" , data=lecture( exports={ "pdf": old } ) , cancel="late" )
		self.assertEqual( export.answer , { "result": { "pages": 0 } } )
		self.assertEqual( ( len( export.written ) , export.deleted ) , ( 1 , list( export.written ) ) )
		self.assertEqual( export.data[ "exports" ][ "pdf" ] , old )

	def test_the_health_check_makes_both_files_without_the_host( self ):
		answer , requests = lambdas.call( LAMBDA , {} )
		self.assertEqual( ( answer[ "result" ][ "pages" ] , requests ) , ( 2 , [] ) )
		self.assertRegex( answer[ "result" ][ "pdf" ] , "^[0-9a-f]{64}$" )
		# The time is the only thing in the PDF that differs.
		time.sleep( 1.1 )
		self.assertEqual( lambdas.call( LAMBDA , {} )[ 0 ] , answer )


def stamp( seconds_ago=0 ):
	return datetime.fromtimestamp( time.time() - seconds_ago , timezone.utc ).strftime( "%Y-%m-%dT%H:%M:%SZ" )


def claim( run="r1" , seconds_ago=0 , text="loading" ):
	"""What a page writes into the doc when it takes the place of an export."""
	return { "id": run , "by": "Ada" , "at": stamp( seconds_ago ) , "beat": stamp( seconds_ago ) , "done": 0 , "text": text }


class Claimed( Checks ):
	"""Only one export of a kind runs for a video, and the doc says which."""

	def test_a_run_that_has_the_place_writes_beats_and_gives_the_place_back_with_its_result( self ):
		for kind in ( "pdf" , "pptx" ):
			with self.subTest( kind=kind ):
				export = run( kind , data=lecture( runs={ kind: claim( text="waiting" ) } ) , given={ "run": "r1" } )
				self.assertEqual( export.answer[ "result" ][ "pages" ] , 37 )
				beats = [ fields for event , fields in export.events if event == "set" and f"/runs/{kind}/beat" in fields ]
				self.assertGreaterEqual( len( beats ) , 1 )
				self.assertEqual( set( beats[ 0 ] ) , { f"/runs/{kind}/{name}" for name in ( "beat" , "done" , "text" ) } )
				# The file, and the place given back, are one request.
				self.assertEqual( [ one[ 0 ] for one in export.events[ -2: ] ] , [ "set" , "remove" ] )
				self.assertEqual( export.events[ -1 ] , ( "remove" , [ f"/runs/{kind}" ] ) )
				self.assertEqual( [ [ change[ "verb" ] for change in one[ "input" ][ "changes" ] ] for one in export.requests if one[ "verb" ] == "docs.batch" ] , [ [ "docs.set" , "docs.remove" ] ] )
				self.assertNotIn( kind , export.data[ "runs" ] )
				self.assertEqual( export.data[ "exports" ][ kind ][ "pages" ] , 37 )

	def test_a_run_whose_place_is_somebody_elses_does_nothing( self ):
		for runs in ( { "pdf": claim( "other" ) } , {} , { "pdf": "no" } , { "pptx": claim() } ):
			with self.subTest( runs=runs ):
				export = run( "pdf" , data=lecture( runs=runs ) , given={ "run": "r1" } )
				self.assertEqual( export.answer[ "error" ][ "code" ] , "not_claimed" )
				self.assertEqual( ( export.written , export.events ) , ( {} , [] ) )

	def test_a_run_without_a_place_stops_for_a_run_that_is_alive_and_goes_on_for_one_that_is_not( self ):
		export = run( "pdf" , data=lecture( runs={ "pdf": claim( "other" ) } ) )
		self.assertEqual( export.answer[ "error" ][ "code" ] , "running" )
		self.assertEqual( ( export.written , export.events ) , ( {} , [] ) )
		# The other kind does not matter, and neither does one that has not written for a minute.
		for runs in ( { "pptx": claim( "other" ) } , { "pdf": claim( "other" , 151 ) } , { "pdf": { "id": "x" , "beat": "never" } } ):
			with self.subTest( runs=runs ):
				export = run( "pdf" , data=lecture( runs=runs ) )
				self.assertEqual( export.answer[ "result" ][ "pages" ] , 37 )
				self.assertEqual( [ one[ 0 ] for one in export.events ] , [ "set" ] )
		# Somebody who waits for their turn has more time.
		self.assertEqual( run( "pdf" , data=lecture( runs={ "pdf": claim( "other" , 120 , "waiting" ) } ) ).answer[ "error" ][ "code" ] , "running" )
		self.assertEqual( run( "pdf" , data=lecture( runs={ "pdf": claim( "other" , 400 , "waiting" ) } ) ).answer[ "result" ][ "pages" ] , 37 )

	def test_a_run_that_fails_gives_the_place_back_and_keeps_what_there_was( self ):
		old = { "file": "old" , "pages": 2 , "size": "picture" , "made_at": "2026-01-01T00:00:00Z" }
		data = lecture( exports={ "pdf": old } , runs={ "pdf": claim() } , slides=[] )
		export = run( "pdf" , data=data , given={ "run": "r1" } , existing={ "old": PDF } )
		self.assertEqual( export.answer[ "error" ][ "code" ] , "no_slides" )
		self.assertEqual( export.events[ -1 ] , ( "remove" , [ "/runs/pdf" ] ) )
		self.assertEqual( export.data[ "exports" ][ "pdf" ] , old )
		self.assertNotIn( "pdf" , export.data[ "runs" ] )

	def test_a_run_that_is_cancelled_gives_the_place_back_and_saves_nothing_else( self ):
		export = run( "pdf" , data=lecture( runs={ "pdf": claim() } ) , given={ "run": "r1" } , cancel=True )
		self.assertEqual( export.answer , { "result": { "pages": 0 } } )
		self.assertEqual( export.written , {} )
		self.assertEqual( export.events[ -1 ] , ( "remove" , [ "/runs/pdf" ] ) )
		self.assertNotIn( "exports" , export.data )

	def test_a_run_that_lost_its_place_does_not_write_its_file_into_the_doc( self ):
		# Somebody took the place in the doc while this one was slow.
		taken = Export.set

		def set_and_lose( self , given ):
			answer = taken( self , given )
			if "/runs/pdf/beat" in given[ "fields" ]:
				self.data[ "runs" ][ "pdf" ] = claim( "newer" )
			return answer

		Export.set = set_and_lose
		try:
			export = run( "pdf" , data=lecture( runs={ "pdf": claim() } ) , given={ "run": "r1" } )
		finally:
			Export.set = taken
		self.assertEqual( export.answer[ "error" ][ "code" ] , "not_claimed" )
		self.assertEqual( export.data[ "runs" ][ "pdf" ][ "id" ] , "newer" )
		self.assertNotIn( "exports" , export.data )
		# Its file is not left behind.
		self.assertEqual( export.deleted , list( export.written ) )

	def test_a_bad_run_is_refused( self ):
		self.assertEqual( run( "pdf" , given={ "run": 5 } ).answer[ "error" ][ "code" ] , "bad_run" )


class Schemas( Checks ):
	"""The parts of a PowerPoint file against the transitional schemas."""

	@classmethod
	def setUpClass( cls ):
		place = CACHE / "ooxml-xsd-278b47b1dedd"
		place.mkdir( parents=True , exist_ok=True )
		for name , checksum in CHECKSUMS.items():
			path = place / name
			if not path.exists() or hashlib.sha256( path.read_bytes() ).hexdigest() != checksum:
				with urllib.request.urlopen( SCHEMAS + name , timeout=60 ) as answer:
					contents = answer.read()
				assert hashlib.sha256( contents ).hexdigest() == checksum , f"{name} is not the file that was meant"
				path.write_bytes( contents )
		cls.schema = etree.XMLSchema( etree.parse( str( place / "pml.xsd" ) ) )

	def test_every_slide_notes_slide_master_layout_and_the_presentation_fit_the_schema( self ):
		unknown , counts = [] , {}
		for size in ( "picture" , "a4" ):
			package = zipfile.ZipFile( io.BytesIO( run( "pptx" , size ).made()[ 1 ] ) )
			names = [ name for name in package.namelist() if re.fullmatch( r"ppt/(slides/slide|notesSlides/notesSlide|slideMasters/slideMaster|slideLayouts/slideLayout|notesMasters/notesMaster)\d+\.xml|ppt/presentation\.xml" , name ) ]
			kinds = { name.split( "/" )[ 1 ] if name.count( "/" ) > 1 else "presentation" for name in names }
			self.assertEqual( kinds , { "slides" , "notesSlides" , "slideMasters" , "slideLayouts" , "notesMasters" , "presentation" } )
			self.assertEqual( len( [ name for name in names if "/slides/" in name ] ) , 37 )
			self.assertEqual( len( [ name for name in names if "/notesSlides/" in name ] ) , 37 )
			for name in names:
				if not self.schema.validate( etree.fromstring( package.read( name ) ) ):
					for error in self.schema.error_log:
						message = re.sub( r"^Element '\{[^}]*\}" , "" , error.message )[ :150 ]
						part = re.sub( r"\d+" , "N" , name )
						counts[ ( part , message ) ] = counts.get( ( part , message ) , 0 ) + 1
						if ( part , message ) not in KNOWN:
							unknown.append( ( name , error.line , error.message ) )
		self.assertEqual( unknown , [] )
		self.assertEqual( counts , KNOWN )


if __name__ == "__main__":
	sys.exit( not unittest.main( exit=False ).result.wasSuccessful() )
