import React from 'react';
import {Link} from 'react-router-dom';
export default function NotFound(){return <section style={{padding:'40px 8px',maxWidth:600}}><h1>Page not found</h1><p>This address does not match an Aureon screen. Your saved records have not changed.</p><p><Link to="/dashboard">Go to Dashboard</Link> · <Link to="/markets">Explore markets</Link></p></section>;}
