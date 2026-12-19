import { createServer } from 'node:http';
import { handle } from './ledger.js';

createServer(handle).listen(3000);
