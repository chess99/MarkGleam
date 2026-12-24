import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'

export function googleFixture(client: string, email: string) {
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  const kid=randomUUID(), sub=randomUUID(), header=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT',kid})).toString('base64url')
  const key={...publicKey.export({format:'jwk'}),use:'sig',alg:'RS256',kid}
  function issue(nonce?:string,emailVerified=true) {
    const now=Math.floor(Date.now()/1000), claims={iss:'https://accounts.google.com',aud:client,sub,email,email_verified:emailVerified,name:'Test user',
      exp:now+300,iat:now,...(nonce&&{nonce})}
    const content=header+'.'+Buffer.from(JSON.stringify(claims)).toString('base64url')
    return content+'.'+sign('sha256',Buffer.from(content),privateKey).toString('base64url')
  }
  return {key,issue}
}
