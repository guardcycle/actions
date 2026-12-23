import {cooldownReport} from '../src/review.mjs';
import {finish, hoursInput} from '../src/io.mjs';

finish(cooldownReport(process.env['INPUT_PUBLISHED-AT'], Date.now(), hoursInput()));
