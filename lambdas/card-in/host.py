"""How a lambda asks the host for something."""

import json
import urllib.error
import urllib.request


class Failure( Exception ):
	"""An error for the caller, in the form the host takes."""

	def __init__( self , code , message , status , details=None ):
		super().__init__( message )
		self.code = code
		self.error = { "code": code , "message": message , "status": status }
		if details:
			self.error[ "details" ] = details


def send( context , verb , given ):
	"""Uses a verb of the host and gives its result."""
	body = { name: context[ name ] for name in ( "key" , "request_id" , "action_id" ) }
	request = urllib.request.Request(
		context[ "address" ] ,
		data=json.dumps( body | { "verb": verb , "input": given } ).encode() ,
		headers={ "Content-Type": "application/json" } ,
	)
	try:
		with urllib.request.urlopen( request ) as answer:
			envelope = json.load( answer )
	except urllib.error.HTTPError as answer:
		envelope = json.load( answer )
	if "error" in envelope:
		error = envelope[ "error" ]
		raise Failure( error[ "code" ] , error[ "message" ] , envelope[ "status" ] , error.get( "details" ) )
	return envelope[ "result" ]
