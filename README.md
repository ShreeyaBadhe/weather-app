# Weather Insights Web App

A full-stack weather web application built with **React, TypeScript, HTML, CSS, and Flask**.  
The app provides real-time weather forecasts, historical weather trends, climate facts, and location-based weather insights through an interactive and responsive interface.

## Preview

![Weather App Preview](frontend/public/weather_app.gif)

## Features

- Real-time weather forecast by location
- Historical weather trends and analysis
- Heat index and precipitation insights
- Location-based search using geocoding
- Climate facts and weather-related event data
- Responsive frontend built for a smooth user experience

## Tech Stack

### Frontend
- React
- TypeScript
- HTML
- CSS
- Vite

### Backend
- Python
- Flask
- Flask-CORS
- Requests

### APIs / Data Sources
- Open-Meteo API
- OpenStreetMap Nominatim
- Wikipedia API
- NASA EONET API

## Project Structure

```bash
weather-app/
│
├── backend/
│   ├── app.py
│   ├── requirements.txt
│   └── venv/   # local only, not pushed to Git
│
├── frontend/
│   ├── public/
│   │   ├── bg-clear.jpg
│   │   ├── bg-hot.jpg
│   │   ├── bg-rain.jpg
│   │   └── weather_app.gif
│   ├── src/
│   ├── package.json
│   └── vite.config.ts
│
└── README.md
