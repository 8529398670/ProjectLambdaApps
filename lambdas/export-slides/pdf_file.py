"""Writes a PDF with one picture on each page.

It is written directly. A JPEG can go into a PDF as it is, so a picture that was not cut is in the
file byte for byte, and the file is hardly larger than the pictures. Each page is written when its
picture comes, so that only one picture is in memory."""

from datetime import datetime , timezone

import pictures

POINT = 12700


def text_of( value ):
	"""A text for a PDF: in brackets if it is plain, and else in UTF-16."""
	if all( 32 <= ord( letter ) < 127 for letter in value ):
		escaped = value.replace( "\\" , "\\\\" ).replace( "(" , "\\(" ).replace( ")" , "\\)" )
		return f"({escaped})".encode( "ascii" )
	return b"<FEFF" + value.encode( "utf-16-be" ).hex().upper().encode( "ascii" ) + b">"


class Pdf:
	"""The objects are numbered ahead: the catalog, the page tree and the info, and then for each page
	the page, what it draws and the picture."""

	def __init__( self , path , title , page , count ):
		self.file , self.page , self.count , self.pages = open( path , "wb" ) , page , count , 0
		self.offsets = {}
		self.file.write( b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n" )
		numbers = [ 4 + 3 * number for number in range( count ) ]
		kids = " ".join( f"{number} 0 R" for number in numbers )
		self.write( 1 , b"<< /Type /Catalog /Pages 2 0 R >>" )
		self.write( 2 , f"<< /Type /Pages /Kids [{kids}] /Count {count} >>".encode( "ascii" ) )
		stamp = datetime.now( timezone.utc ).strftime( "D:%Y%m%d%H%M%SZ" )
		info = b"<< /Title " + text_of( title ) + b" /Producer (export-slides) /CreationDate " + text_of( stamp ) + b" >>"
		self.write( 3 , info )

	def write( self , number , body , stream=None ):
		self.offsets[ number ] = self.file.tell()
		self.file.write( f"{number} 0 obj\n".encode( "ascii" ) )
		self.file.write( body )
		if stream is not None:
			self.file.write( b"\nstream\n" + stream + b"\nendstream" )
		self.file.write( b"\nendobj\n" )

	def add( self , picture ):
		page , width , height = 4 + 3 * self.pages , *self.page
		with open( picture.path , "rb" ) as file:
			data = file.read()
		left , top , wide , high = pictures.fit( picture.width , picture.height , width / POINT , height / POINT )
		# The page goes from the bottom up.
		bottom = height / POINT - top - high
		colors = "/DeviceGray" if picture.is_gray else "/DeviceRGB"
		box = f"[0 0 {width / POINT:.2f} {height / POINT:.2f}]"
		self.write( page , (
			f"<< /Type /Page /Parent 2 0 R /MediaBox {box} "
			f"/Resources << /XObject << /Im0 {page + 2} 0 R >> >> /Contents {page + 1} 0 R >>"
		).encode( "ascii" ) )
		drawing = f"q {wide:.2f} 0 0 {high:.2f} {left:.2f} {bottom:.2f} cm /Im0 Do Q".encode( "ascii" )
		self.write( page + 1 , f"<< /Length {len( drawing )} >>".encode( "ascii" ) , drawing )
		self.write( page + 2 , (
			f"<< /Type /XObject /Subtype /Image /Width {picture.width} /Height {picture.height} "
			f"/ColorSpace {colors} /BitsPerComponent 8 /Filter /DCTDecode /Length {len( data )} >>"
		).encode( "ascii" ) , data )
		self.pages += 1

	def finish( self ):
		assert self.pages == self.count
		start , total = self.file.tell() , 3 + 3 * self.count
		self.file.write( f"xref\n0 {total + 1}\n0000000000 65535 f \n".encode( "ascii" ) )
		for number in range( 1 , total + 1 ):
			self.file.write( f"{self.offsets[ number ]:010d} 00000 n \n".encode( "ascii" ) )
		self.file.write(
			f"trailer\n<< /Size {total + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n{start}\n%%EOF\n".encode( "ascii" )
		)
		self.file.close()
