"""Writes a PowerPoint file with one picture on each slide, and its time in the notes."""

from datetime import datetime , timezone

from pptx import Presentation
from pptx.util import Emu

import pictures

# The slide layout with nothing on it.
BLANK = 6


class Pptx:
	"""The pictures stay in memory until the file is saved, because the library keeps them there."""

	def __init__( self , path , title , page , count ):
		self.path , self.page , self.slides = path , page , 0
		self.deck = Presentation()
		self.deck.slide_width , self.deck.slide_height = Emu( page[ 0 ] ) , Emu( page[ 1 ] )
		now = datetime.now( timezone.utc ).replace( tzinfo=None , microsecond=0 )
		properties = self.deck.core_properties
		properties.title , properties.created , properties.modified , properties.revision = title , now , now , 1
		for name in ( "author" , "last_modified_by" , "subject" , "keywords" , "comments" , "category" , "content_status" ):
			setattr( properties , name , "" )

	def add( self , picture , alt , note ):
		self.slides += 1
		slide = self.deck.slides.add_slide( self.deck.slide_layouts[ BLANK ] )
		left , top , width , height = pictures.fit( picture.width , picture.height , *self.page )
		shape = slide.shapes.add_picture( picture.path , Emu( round( left ) ) , Emu( round( top ) ) , Emu( round( width ) ) , Emu( round( height ) ) )
		shape.name = f"Slide {self.slides}"
		shape._element.nvPicPr.cNvPr.set( "descr" , alt )
		slide.notes_slide.notes_text_frame.text = note

	def finish( self ):
		self.deck.save( self.path )
