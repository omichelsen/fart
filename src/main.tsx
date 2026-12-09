import { h, render } from 'preact'
import { App } from './app'
import { init } from './offline'
import './styles.css'

init()

const root = document.getElementById('app')
if (root) {
	render(<App />, root)
}
