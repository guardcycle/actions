import {cooldown} from '../src/review.mjs';
import {finish, hoursInput} from '../src/io.mjs';

finish(cooldown(process.env['INPUT_PUBLISHED-AT'], Date.now(), hoursInput()));
