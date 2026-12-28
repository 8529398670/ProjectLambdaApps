"""Runs remind, add-card and card-in against a pretend host."""

import base64
import json
import unittest

from lambdas import call


def error( code , status=400 , **details ):
	return lambda _: ( status , { "error": { "code": code , "message": "No." , "details": details } } )


def fine( result=None ):
	return lambda _: ( 200 , { "result": result or {} } )


def sent( requests , verb ):
	return [ one[ "input" ] for one in requests if one[ "verb" ] == verb ]


class Remind( unittest.TestCase ):
	GIVEN = { "card": "a" , "at": "2027-03-01T09:00" , "says": "A card is due" }

	def run_with( self , get , given=None , send=None ):
		answers = { "docs.get": get , "notices.send": send or fine() }
		answer , requests = call( "remind" , given or self.GIVEN , answers=answers )
		return answer , sent( requests , "notices.send" )

	def test_tells_what_is_due( self ):
		doc = fine( { "id": "a" , "data": { "title": "Milk" , "due": "2027-03-01" } } )
		answer , told = self.run_with( doc )
		self.assertEqual( answer , { "result": { "told": True } } )
		wanted = { "title": "A card is due" , "link": "/card/a" , "doc": { "collection": "cards" , "id": "a" } , "tag": "card:a" }
		self.assertEqual( told , [ wanted ] )
		_ , told = self.run_with( doc , self.GIVEN | { "name": "Milk" } )
		self.assertEqual( told , [ wanted | { "text": "Milk" } ] )

	def test_only_devices_can_read_it( self ):
		answer , told = self.run_with( error( "no_key" , 403 ) )
		self.assertEqual( ( answer , len( told ) ) , ( { "result": { "told": True } } , 1 ) )

	def test_nobody_needs_it( self ):
		for data in [
			{ "due": "2027-03-01" , "done": True } ,
			{ "due": "2027-03-02" } ,
			{ "due": "2027-03-01" , "due_time": "10:00" } ,
			{ "due": None } ,
			{} ,
		]:
			answer , told = self.run_with( fine( { "id": "a" , "data": data } ) )
			self.assertEqual( ( answer , told ) , ( { "result": { "told": False } } , [] ) , data )
		self.assertEqual( self.run_with( error( "not_found" , 404 ) ) , ( { "result": { "told": False } } , [] ) )
		answer , _ = self.run_with( error( "no_key" , 403 ) , send=error( "not_found" , 404 ) )
		self.assertEqual( answer , { "result": { "told": False } } )

	def test_a_failure_is_told( self ):
		answer , _ = self.run_with( error( "host_failed" , 500 ) )
		self.assertEqual( answer[ "error" ][ "code" ] , "host_failed" )


class AddCard( unittest.TestCase ):
	BOARD = { "lists": { "todo": {} , "later": {} } }

	def run_with( self , given , board=BOARD , **answers ):
		get = error( "no_key" , 403 ) if board is None else fine( { "id": "b" , "data": board } )
		answers = { "docs.get": get , "docs.create": fine() , "schedules.save": fine() } | { name.replace( "_" , "." ): one for name , one in answers.items() }
		context = { "caller": { "id": "me" } }
		return call( "add-card" , given , answers=answers , context=context )

	def test_a_card( self ):
		answer , requests = self.run_with( { "title": " Oat\n milk " } )
		[ made ] = sent( requests , "docs.create" )
		self.assertEqual( answer , { "result": { "id": made[ "id" ] , "reminder": False } } )
		self.assertGreater( made[ "data" ].pop( "order" ) , 1_700_000_000_000 )
		self.assertEqual( made[ "data" ] , { "title": "Oat milk" , "note": "" , "list": "todo" , "done": False } )
		self.assertNotIn( "group" , made )
		self.assertEqual( sent( requests , "schedules.save" ) , [] )

	def test_a_day( self ):
		answer , requests = self.run_with( { "title": "Milk" , "due": "2027-03-01" , "time": "14:30" , "board": "b" , "list": "later" } , self.BOARD | { "group": "g" , "names_in_reminders": True } )
		self.assertTrue( answer[ "result" ][ "reminder" ] )
		[ made ] , [ saved ] = sent( requests , "docs.create" ) , sent( requests , "schedules.save" )
		self.assertEqual( made[ "group" ] , "g" )
		kept = { name: made[ "data" ][ name ] for name in ( "board" , "list" , "due" , "due_time" , "due_by" ) }
		self.assertEqual( kept , { "board": "b" , "list": "later" , "due": "2027-03-01" , "due_time": "14:30" , "due_by": "me" } )
		self.assertEqual( ( saved[ "name" ] , saved[ "at" ] ) , ( f"card:{made[ 'id' ]}" , "2027-03-01T14:30" ) )
		self.assertEqual( saved[ "input" ] , { "card": made[ "id" ] , "at": "2027-03-01T14:30" , "says": "A card is due" , "name": "Milk" } )

	def test_only_devices_can_read_the_board( self ):
		answer , requests = self.run_with( { "title": "Milk" , "due": "2027-03-01" , "list": "any" } , None )
		self.assertTrue( answer[ "result" ][ "reminder" ] )
		self.assertEqual( sent( requests , "schedules.save" )[ 0 ][ "input" ].get( "name" ) , None )

	def test_a_day_that_is_over( self ):
		answer , requests = self.run_with( { "title": "Milk" , "due": "2020-03-01" } , schedules_save=error( "bad_input" , field="at" ) )
		self.assertFalse( answer[ "result" ][ "reminder" ] )
		self.assertEqual( len( sent( requests , "docs.create" ) ) , 1 )

	def test_bad_input( self ):
		for given , field in [
			( { "title": " " } , "title" ) ,
			( { "title": "a" , "time": "10:00" } , "time" ) ,
			( { "title": "a" , "due": "2027-02-30" } , "due" ) ,
			( { "title": "a" , "list": "none" } , "list" ) ,
		]:
			answer , requests = self.run_with( given )
			self.assertEqual( ( answer[ "error" ][ "code" ] , answer[ "error" ][ "details" ][ "field" ] ) , ( "bad_input" , field ) )
			self.assertEqual( sent( requests , "docs.create" ) , [] )
		answer , _ = self.run_with( { "title": "a" , "board": "x" } , docs_get=error( "not_found" , 404 ) )
		self.assertEqual( answer[ "error" ][ "details" ] , { "field": "board" } )


class CardIn( unittest.TestCase ):
	def run_with( self , body , query="" , kind="application/json" , create=None , **headers ):
		headers = { "content-type": kind } | { name.replace( "_" , "-" ): one for name , one in headers.items() }
		given = { "method": "POST" , "headers": headers , "query": query , "body": base64.b64encode( body.encode() ).decode() }
		answer , requests = call( "card-in" , given , answers={ "docs.create": create or fine() } )
		return answer , sent( requests , "docs.create" )

	def test_what_it_makes_of_it( self ):
		for sent_in , title , note in [
			( { "title": "Milk" , "text": "Two" , "link": "https://a.example" } , "Milk" , "Two\n\nhttps://a.example" ) ,
			( { "text": "First\nsecond" } , "First" , "second" ) ,
			( { "link": "https://a.example" } , "https://a.example" , "" ) ,
			( { "title": 7 , "text": None } , "7" , "" ) ,
			( { "title": "x" * 2000 } , "x" * 1000 , "" ) ,
		]:
			answer , [ made ] = self.run_with( json.dumps( sent_in ) )
			self.assertEqual( answer , { "result": { "status": 200 } } )
			self.assertEqual( ( made[ "data" ][ "title" ] , made[ "data" ][ "note" ] , made[ "data" ][ "list" ] ) , ( title , note , "todo" ) )
			self.assertNotIn( "board" , made[ "data" ] )

	def test_a_form_and_a_board( self ):
		_ , [ made ] = self.run_with( "title=Oat+milk&link=https%3A%2F%2Fa.example" , "board=b&list=later" , "application/x-www-form-urlencoded; charset=utf-8" )
		self.assertEqual( ( made[ "data" ][ "title" ] , made[ "data" ][ "board" ] , made[ "data" ][ "list" ] ) , ( "Oat milk" , "b" , "later" ) )

	def test_the_same_twice( self ):
		all_made = [ self.run_with( "{\"title\": \"a\"}" , webhook_id=name )[ 1 ][ 0 ][ "id" ] for name in ( "one" , "one" , "two" ) ]
		self.assertEqual( ( all_made[ 0 ] == all_made[ 1 ] , all_made[ 0 ] == all_made[ 2 ] ) , ( True , False ) )
		answer , _ = self.run_with( "{\"title\": \"a\"}" , create=error( "id_taken" , 409 ) )
		self.assertEqual( answer , { "result": { "status": 200 } } )

	def test_nothing_in_it( self ):
		for body in [ "{}" , "[]" , "text" , "{\"title\": \" \"}" , "" ]:
			answer , made = self.run_with( body )
			self.assertEqual( ( answer[ "error" ][ "code" ] , made ) , ( "bad_input" , [] ) , body )


if __name__ == "__main__":
	unittest.main()
