import { App } from './App';
import './styles.css';

const host = document.querySelector<HTMLDivElement>('#app');
if (!host) throw new Error('#app 容器缺失');
new App(host);
