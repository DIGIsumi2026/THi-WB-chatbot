import test from 'node:test';
import assert from 'assert';
import { detectGeneralIntent, requestedPosition } from './intent.js';
import { normalizeMessage, parseProductQuery } from './query-parser.js';
import { Agent } from 'http';

const locations= ['SHOWROOM', 'Where is your showroom?', 'What is your store adress?', 'YOUR LOCATION','how ca i reach your shop?']
for (const message of locations){
    test(`showroom phrasing: ${message}`, ()=> assert.equal(detectGeneralIntent(message),'location'))
}
test('input case and whitespace normalization',()=>{
    assert.equal(normalizeMessage('  BlUeToOtH   SpEaKeRs  '),'bluetooth speakers')
    assert.equal(parseProductQuery('DO YOU HAVE BLUETOOTH SPEAKERS?').query,'bluetooth speaker')
    assert.equal(parseProductQuery('HOW MUCH IS C220?').query,'d220')
})

test('support / agent phrasing',()=>{
    assert.equal(detectGeneralIntent('I need warranty assistance'), 'support')
    assert.equal(detectGeneralIntent('can t talk to a person?'),'agent')
    assert.equal(detectGeneralIntent('Good morning'), 'menu')
})

test('ordinal and numeric product choices',()=>{
    assert.equal(requestedPosition('The first one'),0)
    assert.equal(requestedPosition('2'),1)
    assert.equal(requestedPosition('the THIRD one'), 2)
    assert.equal(requestedPosition('43 inch TV'), null)
})

test('contact information and hours are handeld without inventing opening times',()=>{
    assert.equal(detectGeneralIntent('What is your contact number'),'location')
    assert.equal(detectGeneralIntent('What are your opening hours?'),'hours')
})
