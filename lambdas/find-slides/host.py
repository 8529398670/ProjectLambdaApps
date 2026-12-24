"""Everything that talks to the host. The rest of the lambda never sees how."""

import base64
import json
import os
import urllib.error
import urllib.request

CHUNK = 1024 * 1024


class Failure( Exception ):
	"""An error for the caller, in the form that the host takes."""

	def __init__( self , status , code , message , details=None ):
		super().__init__( message )
		self.error = { "status": status , "code": code , "message": message }
		if details:
			self.error[ "details" ] = details


def failure_of( envelope ):
	error = envelope[ "error" ]
	return Failure( envelope[ "status" ] , error[ "code" ] , error[ "message" ] , error.get( "details" ) )


class Host:
	def __init__( self , context ):
		self.context = context
		self.files = context[ "address" ].removesuffix( "/api" ) + "/file"

	def send( self , verb , given ):
		"""Uses a verb of the host and gives its result."""
		body = { name: self.context[ name ] for name in ( "key" , "request_id" , "action_id" ) }
		request = urllib.request.Request(
			self.context[ "address" ] ,
			data=json.dumps( body | { "verb": verb , "input": given } ).encode() ,
			headers={ "Content-Type": "application/json" } ,
		)
		return self.ask( request , json.load )[ "result" ]

	def ask( self , request , read ):
		try:
			with urllib.request.urlopen( request ) as answer:
				return read( answer )
		except urllib.error.HTTPError as answer:
			raise failure_of( json.load( answer ) ) from None

	def file_request( self , address , **options ):
		request = urllib.request.Request( address , **options )
		request.add_header( "Authorization" , f"Bearer {self.context['key']}" )
		return request

	def read_file( self , name , path , on_part ):
		"""Writes a file of the host to the disk. `on_part` gets how much there is, and of how much."""

		def read( answer ):
			size , done = int( answer.headers[ "Content-Length" ] ) , 0
			with open( path , "wb" ) as file:
				while part := answer.read( CHUNK ):
					file.write( part )
					done += len( part )
					on_part( done , size )

		self.ask( self.file_request( f"{self.files}/{name}" ) , read )

	def write_file( self , path , about ):
		"""Saves a file from the disk with a doc, and gives its ID."""
		header = base64.urlsafe_b64encode( json.dumps( about ).encode() ).decode().rstrip( "=" )
		headers = { "Host-File": header , "Content-Length": str( os.path.getsize( path ) ) }
		with open( path , "rb" ) as file:
			request = self.file_request( self.files , data=file , headers=headers )
			return self.ask( request , json.load )[ "result" ][ "id" ]
