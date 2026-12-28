"""Tells the person that the slides of a video are there, or that they are not. The page gives the
texts, and the name of the video only if the person allowed that. The same file is in both lambdas."""

from host import Failure


def send( host , given , what ):
	about = given.get( "tell" )
	if not isinstance( about , dict ) or not isinstance( about.get( what ) , str ):
		return
	doc = given[ "video" ]
	notice = {
		"title": about[ what ] , "link": f"/video/{doc}" , "tag": f"video:{doc}" ,
		"doc": { "collection": "videos" , "id": doc } ,
	}
	if about.get( "name" ):
		notice[ "text" ] = str( about[ "name" ] )[ :1000 ]
	try:
		host.send( "notices.send" , notice )
	except ( Failure , OSError ):
		# The slides are there all the same.
		pass
