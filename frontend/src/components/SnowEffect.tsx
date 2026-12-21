"use client";

import React, { useEffect, useRef, useState } from 'react';

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  drift: number;
  opacity: number;
}

interface SnowPile {
  x: number;
  height: number;
  createdAt: number;
}

export function SnowEffect() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const snowflakesRef = useRef<Snowflake[]>([]);
  const snowPilesRef = useRef<SnowPile[]>([]);
  const animationFrameRef = useRef<number>();
  const [touchPosition, setTouchPosition] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas size
    const resizeCanvas = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    // Create initial snowflakes - spread across screen height
    const createSnowflake = (): Snowflake => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height, // Start distributed across screen
      radius: Math.random() * 3 + 1,
      speed: Math.random() * 1 + 0.5,
      drift: Math.random() * 0.5 - 0.25,
      opacity: Math.random() * 0.6 + 0.4,
    });

    // Initialize snowflakes - reduced count
    for (let i = 0; i < 80; i++) { // Reduced from 150 to 80
      snowflakesRef.current.push(createSnowflake());
    }

    // Add snow pile at bottom - simplified
    const addSnowPile = (x: number) => {
      // Only add every 3rd snowflake to reduce pile count
      if (Math.random() > 0.33) return;
      
      const pile: SnowPile = {
        x,
        height: Math.random() * 2 + 1.5,
        createdAt: Date.now(),
      };
      snowPilesRef.current.push(pile);

      // Limit snow piles more aggressively
      if (snowPilesRef.current.length > 200) { // Reduced from 500 to 200
        snowPilesRef.current.shift();
      }
    };

    // Handle touch/click to clear snow
    const handleInteraction = (clientX: number, clientY: number) => {
      // Removed - no interactive clearing
    };

    const handleMouseMove = (e: MouseEvent) => {
      // Removed
    };

    const handleTouchMove = (e: TouchEvent) => {
      // Removed
    };

    const handleClick = (e: MouseEvent) => {
      // Removed
    };

    // Removed event listeners

    // Animation loop with throttling
    let lastFrameTime = 0;
    const targetFPS = 30; // Target 30 FPS instead of 60
    const frameInterval = 1000 / targetFPS;
    
    const animate = (currentTime: number) => {
      // Throttle to target FPS
      if (currentTime - lastFrameTime < frameInterval) {
        animationFrameRef.current = requestAnimationFrame(animate);
        return;
      }
      lastFrameTime = currentTime;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Update and draw snowflakes
      snowflakesRef.current.forEach((flake, index) => {
        flake.y += flake.speed;
        flake.x += flake.drift;

        // Check if hit bottom
        if (flake.y >= canvas.height - 20) {
          addSnowPile(flake.x);
          // Reset to top
          flake.y = -10;
          flake.x = Math.random() * canvas.width;
        }

        // Wrap horizontally
        if (flake.x > canvas.width) flake.x = 0;
        if (flake.x < 0) flake.x = canvas.width;

        // Draw snowflake with reduced brightness
        ctx.beginPath();
        ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${flake.opacity * 0.6})`; // Reduced brightness
        ctx.fill();
      });

      // Draw snow piles with fade out effect - optimized
      const now = Date.now();
      const maxAge = 8000; // Reduced from 10 seconds to 8 seconds
      
      snowPilesRef.current = snowPilesRef.current.filter(pile => {
        const age = now - pile.createdAt;
        
        if (age > maxAge) return false;

        const opacity = 1 - (age / maxAge);
        
        // Draw pile with reduced brightness
        ctx.beginPath();
        ctx.arc(pile.x, canvas.height - pile.height, pile.height, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 0.4})`;
        ctx.fill();

        // Gradually reduce height faster
        pile.height = Math.max(0, pile.height - 0.02); // Faster reduction
        
        return true;
      });

      animationFrameRef.current = requestAnimationFrame(animate);
    };

    animate(0);

    return () => {
      window.removeEventListener('resize', resizeCanvas);
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 pointer-events-none z-0"
      style={{ 
        mixBlendMode: 'screen',
        willChange: 'transform' // GPU acceleration hint
      }}
    />
  );
}
