"""What runs on a video, kept in a field of its doc, so that everybody who has the video sees it and
only one run of a kind goes on at a time.

The field is `runs`, and each kind in it (`find`, `pdf`, `pptx`) has `id`, which the page made when it
took the place, `by`, `who`, `at`, `beat`, `done` and `text`. A run writes `beat` from a thread of its
own, so that a long step does not look like a dead run. It does so rarely and when a new step begins,
because each time makes a revision of the doc. One that has not written for two and a half minutes is
taken for dead, and another can take its place. The same file is in both lambdas."""

import threading
from datetime import datetime , timezone

from host import Failure

FORMAT = "%Y-%m-%dT%H:%M:%SZ"
# How long without a beat is taken for a dead run, and how often a live one writes. A run that
# has not begun and waits for its turn gets more time.
STALE , QUEUED , BEAT = 150 , 300 , 45


def stamp():
	return datetime.now( timezone.utc ).strftime( FORMAT )


def entry_of( data , kind ):
	"""The entry of a kind, or None."""
	runs = data.get( "runs" ) if isinstance( data , dict ) else None
	entry = runs.get( kind ) if isinstance( runs , dict ) else None
	return entry if isinstance( entry , dict ) else None


def is_live( entry ):
	"""Whether the entry is of a run that has written lately. A time far ahead counts as dead as well."""
	if not isinstance( entry , dict ) or not isinstance( entry.get( "id" ) , str ):
		return False
	try:
		beat = datetime.strptime( entry.get( "beat" ) , FORMAT ).replace( tzinfo=timezone.utc )
	except ( TypeError , ValueError ):
		return False
	return abs( ( datetime.now( timezone.utc ) - beat ).total_seconds() ) < ( QUEUED if entry.get( "text" ) == "waiting" else STALE )


class Claim:
	"""The place of one run in the doc. Without a `run` in the input nothing is written, and a run
	that is live there already stops this one."""

	def __init__( self , host , doc , kind , run ):
		self.host , self.doc , self.kind , self.run = host , doc , kind , run
		self.is_ours , self.done , self.text = False , 0 , "loading"
		self.stopped , self.thread = threading.Event() , None

	@property
	def path( self ):
		return f"/runs/{self.kind}"

	def start( self , data ):
		"""Checks the place, and begins to write beats if it was given to this run."""
		entry = entry_of( data , self.kind )
		if self.run is None:
			if is_live( entry ):
				raise Failure( 409 , "running" , "Another run of this kind goes on for this video." )
			return
		if not isinstance( entry , dict ) or entry.get( "id" ) != self.run:
			raise Failure( 409 , "not_claimed" , "Another run of this kind has the place of this one." )
		self.is_ours = True
		self.write()
		self.thread = threading.Thread( target=self.keep , daemon=True )
		self.thread.start()

	def tell( self , done , text ):
		is_new = text != self.text
		self.done , self.text = round( done , 3 ) , text
		if is_new and self.is_ours:
			self.write()

	def write( self ):
		fields = { f"{self.path}/beat": stamp() , f"{self.path}/done": self.done , f"{self.path}/text": self.text }
		try:
			self.host.send( "docs.set" , { "collection": "videos" , "id": self.doc , "fields": fields } )
		except Failure:
			# Without beats the run is only taken for dead sooner. What it makes is checked at its end.
			pass

	def keep( self ):
		while not self.stopped.wait( BEAT ):
			self.write()

	def end( self ):
		self.stopped.set()
		if self.thread:
			self.thread.join()

	def is_still_ours( self ):
		data = self.host.send( "docs.get" , { "collection": "videos" , "id": self.doc } ).get( "data" )
		return ( entry_of( data , self.kind ) or {} ).get( "id" ) == self.run

	def finish( self , changes ):
		"""Makes the changes of the run and gives the place back, in one step. If another run has the
		place by now, nothing is changed."""
		self.end()
		if not self.is_ours:
			for change in changes:
				self.host.send( change[ "verb" ] , change[ "input" ] )
			return
		if not self.is_still_ours():
			raise Failure( 409 , "not_claimed" , "Another run of this kind took the place of this one." )
		remove = { "verb": "docs.remove" , "input": { "collection": "videos" , "id": self.doc , "fields": [ self.path ] } }
		self.host.send( "docs.batch" , { "changes": [ *changes , remove ] } )
		self.is_ours = False

	def release( self ):
		"""Gives the place back after a run that did not get to its end. If that does not work, the
		beats stop and the place is free a little later."""
		self.end()
		if not self.is_ours:
			return
		try:
			if self.is_still_ours():
				self.host.send( "docs.remove" , { "collection": "videos" , "id": self.doc , "fields": [ self.path ] } )
		except Failure:
			pass
		self.is_ours = False
