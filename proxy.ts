
import { getSessionCookie } from 'better-auth/cookies'
import { NextRequest, NextResponse } from 'next/server'


export function proxy(request: NextRequest) {
  const sessionCookie = getSessionCookie(request)

    if(!sessionCookie && request.nextUrl.pathname.startsWith('/profile')) {
      const login = new URL('/login', request.url)
      login.searchParams.set('redirect', request.nextUrl.pathname)
      return NextResponse.redirect(login)
    }

    return NextResponse.next()
}


export const config = {
  matcher: ['/profile/:path*'],
}