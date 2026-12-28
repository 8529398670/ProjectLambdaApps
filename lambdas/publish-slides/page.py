"""The page of the slides on the public site. It works without its script, which only adds the keys."""

import hashlib
import os
from html import escape

HERE = os.path.dirname( os.path.abspath( __file__ ) )
# What the page says when the caller gives no texts.
TEXTS = { "language": "en" , "slide": "Slide {number} of {count}" , "before": "Previous slide" , "after": "Next slide" , "keys": "Move with the arrow keys" }


def look():
	"""The style and the script, each named by what is in it. So a page that is open while the site
	changes never gets the script of another version."""
	made = {}
	for name in ( "slides.css" , "slides.js" ):
		with open( os.path.join( HERE , "site" , name ) , "rb" ) as file:
			contents = file.read()
		stem , ending = name.split( "." )
		made[ ending ] = ( f"look/{stem}-{hashlib.sha256( contents ).hexdigest()[ :12 ]}.{ending}" , contents )
	return made


def files():
	return list( look().values() )


def clock( seconds ):
	if isinstance( seconds , bool ) or not isinstance( seconds , ( int , float ) ) or not 0 <= seconds < 10 ** 7:
		return None
	hours , rest = divmod( int( seconds ) , 3600 )
	return f"{hours}:{rest // 60:02}:{rest % 60:02}" if hours else f"{rest // 60}:{rest % 60:02}"


def of( title , slides , texts ):
	"""Gives the page. The addresses are whole paths, because the same page can be the first one too."""
	said = TEXTS | { name: text[ :200 ] for name , text in texts.items() if name in TEXTS and isinstance( text , str ) }
	made , count = look() , len( slides )
	figures = []
	for number , slide in enumerate( slides , 1 ):
		name = escape( said[ "slide" ].replace( "{number}" , str( number ) ).replace( "{count}" , str( count ) ) )
		time = clock( slide[ "at" ] )
		steps = ""
		if number > 1:
			steps += f'<a href="#{number - 1}" aria-label="{escape( said[ "before" ] )}">&#8593;</a>'
		if number < count:
			steps += f'<a href="#{number + 1}" aria-label="{escape( said[ "after" ] )}">&#8595;</a>'
		loading = ' loading="lazy"' if number > 2 else ""
		figures.append(
			f'<figure id="{number}" tabindex="-1">'
			f'<img src="{escape( slide[ "path" ] )}" width="{slide[ "width" ]}" height="{slide[ "height" ]}" alt="{name}"{loading}>'
			f'<figcaption><span>{number} / {count}</span>{f"<time>{time}</time>" if time else ""}<nav>{steps}</nav></figcaption>'
			"</figure>\n"
		)
	name = escape( title )
	return (
		f'<!doctype html>\n<html lang="{escape( said[ "language" ] )}">\n<head>\n<meta charset="utf-8">\n'
		'<meta name="viewport" content="width=device-width, initial-scale=1">\n'
		'<meta name="color-scheme" content="light dark">\n<meta name="referrer" content="no-referrer">\n'
		f'<title>{name}</title>\n<link rel="stylesheet" href="/{made[ "css" ][ 0 ]}">\n'
		f'<script src="/{made[ "js" ][ 0 ]}" defer></script>\n</head>\n<body>\n'
		f'<header><h1>{name}</h1><p class="keys">{escape( said[ "keys" ] )}</p></header>\n'
		f'<main>\n{"".join( figures )}</main>\n</body>\n</html>\n'
	)
